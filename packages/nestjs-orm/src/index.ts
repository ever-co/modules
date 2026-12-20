// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { AsyncLocalStorage } from 'node:async_hooks';
import { Module, type DynamicModule, type FactoryProvider, type ModuleMetadata } from '@nestjs/common';
import { createExecutionContext, type ExecutionContext } from '@ever-co/nestjs-context';
import { createEvent, type DomainEvent, type EventOutbox } from '@ever-co/nestjs-events';
import { migrationDialect } from '@ever-co/nestjs-migrations';
import {
  bindScopedRepository, defaultScopeSpec, RUNGS,
  type Branches, type FieldMap, type OrganizationEntity, type PersistenceAdapter,
  type RungEntity, type ScopedPersistenceAdapter, type ScopeLevel, type ScopeRung, type ScopeSpec,
  type TenantEntity,
} from '@ever-co/nestjs-tenancy';

export interface TransactionDriver<Manager> {
  readonly kind: 'typeorm' | 'mikro-orm';
  readonly dialect: 'postgres' | 'mysql' | 'sqlite';
  /** Stable connection identity shared by every host for the same SQLite connection. */
  readonly connection: object;
  transaction<T>(work: (manager: Manager) => Promise<T>): Promise<T>;
}

export interface TypeOrmSource<Manager> {
  /** Carries the concrete manager type across overloaded transaction signatures. */
  readonly manager: Manager;
  readonly options: {
    readonly type: string;
    readonly synchronize?: boolean;
    readonly migrationsRun?: boolean;
    readonly dropSchema?: boolean;
  };
  transaction<T>(work: (manager: Manager) => Promise<T>): Promise<T>;
}

export interface MikroOrmSource<Manager> {
  readonly em: {
    getConnection(): object;
    fork(): {
      transactional<T>(work: (manager: Manager) => Promise<T>): Promise<T>;
    };
  };
}

/** Adapt an existing SQL data source. Never initialize or synchronize it here. */
export function typeOrmDriver<Manager>(source: TypeOrmSource<Manager>): TransactionDriver<Manager> {
  const { type, synchronize, migrationsRun, dropSchema } = source.options;
  if (synchronize || migrationsRun || dropSchema) throw new Error('Disable automatic schema changes');
  const dialect = migrationDialect(type);
  return Object.freeze({
    kind: 'typeorm', dialect, connection: source, transaction: source.transaction.bind(source),
  });
}

/** Use the root manager only to obtain a fresh identity map for each transaction. */
export function mikroOrmDriver<Manager>(
  source: MikroOrmSource<Manager>, dialect: TransactionDriver<Manager>['dialect'],
): TransactionDriver<Manager> {
  const { em } = source;
  return Object.freeze({
    kind: 'mikro-orm', dialect, connection: em.getConnection(),
    transaction: <T>(work: (manager: Manager) => Promise<T>) => em.fork().transactional(work),
  });
}

export interface OrmOptions<Manager> {
  readonly driver: TransactionDriver<Manager>;
  readonly outbox: EventOutbox<Manager>;
}

export interface TransactionRepository<Row extends RungEntity> {
  find(branches: Branches): Promise<readonly Row[]>;
  insert(values: FieldMap): Promise<Row>;
  update(branches: Branches, values: FieldMap): Promise<number>;
  remove(branches: Branches): Promise<number>;
  /** The only operation that moves a row to a declared rung above this binding's, under a named permission. */
  reassign(branches: Branches, to: ScopeRung, permission: string): Promise<number>;
}

declare const rowType: unique symbol;

/** Opaque capability issued by one host. The token carries no connection or transaction data. */
export interface RepositoryBinding<Row extends RungEntity> {
  readonly [rowType]: Row;
}

export interface UnitOfWork {
  readonly context: ExecutionContext;
  repository<Row extends RungEntity>(binding: RepositoryBinding<Row>): TransactionRepository<Row>;
  enqueue(event: DomainEvent): Promise<void>;
}

export interface OrmHost<Manager> {
  readonly kind: TransactionDriver<Manager>['kind'];
  readonly dialect: TransactionDriver<Manager>['dialect'];
  bind<Row extends OrganizationEntity>(
    level: 'organization', factory: (manager: Manager) => PersistenceAdapter<Row>,
  ): RepositoryBinding<Row>;
  bind<Row extends TenantEntity>(
    level: 'tenant', factory: (manager: Manager) => PersistenceAdapter<Row>,
  ): RepositoryBinding<Row>;
  /** A rung binding names the declaration its mapping made (`scopeSpec(mapping.scope)`), so a consumer cannot
      choose a rung the table does not have. `global` is reachable through this overload and nothing else. */
  bind<Row extends RungEntity>(
    level: ScopeRung, factory: (manager: Manager) => ScopedPersistenceAdapter<Row>, spec: ScopeSpec,
  ): RepositoryBinding<Row>;
  transaction<T>(
    context: ExecutionContext, work: (unit: UnitOfWork) => Promise<T>, existing?: UnitOfWork,
  ): Promise<T>;
}

export const ORM_HOST = Symbol.for('@ever-co/nestjs-orm/host');

const queues = new WeakMap<object, Promise<void>>();
// Only an opaque lifetime marker is ambient. Scope always arrives through an explicit context.
const active = new AsyncLocalStorage<{ open: boolean }>();

function serialize<T>(connection: object, run: () => Promise<T>): Promise<T> {
  const started = (queues.get(connection) ?? Promise.resolve()).then(run);
  const release = () => {
    if (queues.get(connection) === tail) queues.delete(connection);
  };
  const tail = started.then(release, release);
  queues.set(connection, tail);
  return started;
}

function identical(a: ExecutionContext, b: ExecutionContext): boolean {
  return a.tenantId === b.tenantId && a.organizationId === b.organizationId &&
    a.actor.id === b.actor.id && a.actor.kind === b.actor.kind && a.correlationId === b.correlationId &&
    a.locale === b.locale && a.permissions.length === b.permissions.length &&
    a.permissions.every((key, index) => b.permissions[index] === key);
}

type Join = <T>(context: ExecutionContext, work: (unit: UnitOfWork) => Promise<T>) => Promise<T>;

export function createOrmHost<Manager>({ driver, outbox }: OrmOptions<Manager>): OrmHost<Manager> {
  const { kind, dialect, connection } = driver;
  if ((kind !== 'typeorm' && kind !== 'mikro-orm') ||
      (dialect !== 'postgres' && dialect !== 'mysql' && dialect !== 'sqlite') ||
      !connection || typeof connection !== 'object') throw new TypeError('Invalid transaction driver');
  const begin = driver.transaction.bind(driver);
  const enqueue = outbox.enqueue.bind(outbox);
  const mappings = new WeakMap<object, {
    level: ScopeLevel;
    factory: (manager: Manager) => ScopedPersistenceAdapter<RungEntity>;
    spec: ScopeSpec;
  }>();
  const joins = new WeakMap<UnitOfWork, Join>();

  function bind<Row extends RungEntity>(
    level: ScopeLevel, factory: (manager: Manager) => ScopedPersistenceAdapter<Row>, spec?: ScopeSpec,
  ): RepositoryBinding<Row> {
    if (!RUNGS.includes(level) || typeof factory !== 'function') {
      throw new TypeError('Invalid repository binding');
    }
    // Only a mapping that declared the rung can produce a `global` binding; the host never invents a spec.
    if (level === 'global' && spec === undefined) throw new TypeError('A global binding needs the mapping scope declaration');
    const declared = spec ?? defaultScopeSpec(level);
    if (!declared.rungs.includes(level)) throw new TypeError('Binding level is not a declared rung of the table');
    const token = Object.freeze({}) as RepositoryBinding<Row>;
    mappings.set(token, { level, factory, spec: declared });
    return token;
  }

  async function execute<T>(context: ExecutionContext, work: (unit: UnitOfWork) => Promise<T>): Promise<T> {
    return begin(async manager => {
      const marker = { open: true };
      const pending = new Set<Promise<unknown>>();
      let failure: { reason: unknown } | undefined;

      function checkActive() {
        if (!marker.open || active.getStore() !== marker) throw new Error('Inactive or foreign transaction');
      }

      // Never let an ignored or caught operation error turn a failed write into a commit.
      function run<Result>(operation: () => Promise<Result>): Promise<Result> {
        let task: Promise<Result>;
        try {
          checkActive();
          if (failure) throw failure.reason;
          task = Promise.resolve(operation());
        } catch (error) {
          task = Promise.reject(error);
        }
        pending.add(task);
        task.then(() => pending.delete(task), reason => {
          failure ??= { reason };
          pending.delete(task);
        });
        return task;
      }

      function repository<Row extends RungEntity>(token: RepositoryBinding<Row>): TransactionRepository<Row> {
        checkActive();
        const mapping = mappings.get(token);
        if (!mapping) throw new TypeError('Unknown or foreign repository binding');
        const adapter = mapping.factory(manager) as ScopedPersistenceAdapter<Row>;
        // One call, one level, one declaration: the rung comes from the mapping recorded at bind() time, so
        // `'Binding level is not a declared rung of the table'` stays the host's refusal, not the consumer's.
        const scoped = bindScopedRepository(mapping.level, adapter, mapping.spec);
        const bound: TransactionRepository<Row> = {
          find: branches => run(() => scoped.find(context, branches)) as Promise<readonly Row[]>,
          insert: values => run(() => scoped.insert(context, values)) as Promise<Row>,
          update: (branches, data) => run(() => scoped.update(context, branches, data)),
          remove: branches => run(() => scoped.remove(context, branches)),
          reassign: (branches, to, permission) => run(() => scoped.reassign(context, branches, to, permission)),
        };
        return Object.freeze(bound);
      }

      const unit: UnitOfWork = Object.freeze({
        context, repository,
        enqueue: (event: DomainEvent) => run(() => {
          const snapshot = createEvent(event, event.payload);
          if (snapshot.scope.tenantId !== context.tenantId ||
              snapshot.scope.organizationId !== context.organizationId ||
              snapshot.correlationId !== context.correlationId) throw new Error('Event scope mismatch');
          return enqueue(manager, snapshot);
        }),
      });
      joins.set(unit, (input, nested) => run(() => {
        if (!identical(context, createExecutionContext(input))) throw new Error('Transaction context mismatch');
        return nested(unit);
      }));
      return active.run(marker, async () => {
        try {
          const result = await work(unit);
          if (failure) throw failure.reason;
          if (pending.size) throw new Error('Unfinished transaction operations');
          return result;
        } finally {
          marker.open = false;
          joins.delete(unit);
          await Promise.allSettled(pending);
        }
      });
    });
  }

  function transaction<T>(
    input: ExecutionContext, work: (unit: UnitOfWork) => Promise<T>, existing?: UnitOfWork,
  ): Promise<T> {
    if (existing !== undefined) {
      const join = joins.get(existing);
      if (!join) return Promise.reject(new Error('Inactive or foreign transaction'));
      return join(input, work);
    }
    if (active.getStore()?.open) return Promise.reject(new Error('Pass the existing unit to join a transaction'));
    let context: ExecutionContext;
    try {
      context = createExecutionContext(input);
    } catch (error) { return Promise.reject(error); }
    const run = () => execute(context, work);
    return dialect === 'sqlite' ? serialize(connection, run) : run();
  }
  return Object.freeze({ kind, dialect, bind, transaction });
}

export interface AsyncOrmOptions<Manager> extends Pick<ModuleMetadata, 'imports'>,
  Pick<FactoryProvider<OrmOptions<Manager>>, 'useFactory' | 'inject'> {}

export class OrmHostModule {
  static forRoot<Manager>(options: OrmOptions<Manager>): DynamicModule {
    return {
      module: OrmHostModule,
      providers: [{ provide: ORM_HOST, useValue: createOrmHost(options) }],
      exports: [ORM_HOST],
    };
  }

  static forRootAsync<Manager>({ imports = [], inject = [], useFactory }: AsyncOrmOptions<Manager>): DynamicModule {
    return {
      module: OrmHostModule,
      imports: [...imports],
      providers: [{
        provide: ORM_HOST, inject: [...inject],
        useFactory: async (...args: unknown[]) => createOrmHost(await useFactory(...args)),
      }],
      exports: [ORM_HOST],
    };
  }
}

Module({})(OrmHostModule);

export * from './entity';
