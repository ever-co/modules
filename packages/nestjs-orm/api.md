# API report

## dist/index.d.cts

```ts
import { DynamicModule, FactoryProvider, ModuleMetadata } from "@nestjs/common";
import { ExecutionContext } from "@ever-co/nestjs-context";
import { DomainEvent, EventOutbox } from "@ever-co/nestjs-events";
import { Branches, FieldMap, OrganizationEntity, PersistenceAdapter, RungEntity, ScopeRung, ScopeSpec, ScopedPersistenceAdapter, TenantEntity } from "@ever-co/nestjs-tenancy";
/** Storage metadata for ordinary scalar tables. The ORM adapter resolves names during bootstrap. */
interface Field {
  readonly name: string;
  readonly nullable: boolean;
}
export type StorageColumn = Field & ({
  readonly type: 'varchar';
  readonly length?: number;
} | {
  readonly type: 'integer' | 'text';
} | {
  readonly type: 'jsonb' | 'json' | 'simple-json';
} | {
  readonly type: 'boolean';
  readonly default?: boolean;
} | {
  readonly type: 'datetime' | 'timestamp';
  readonly default?: 'now';
} | {
  readonly type: 'decimal';
  readonly precision: number;
  readonly scale: number;
});
export type StorageScope = {
  readonly level: 'global';
} | {
  readonly level: 'tenant';
  readonly tenant: string;
  readonly rungs?: readonly StorageRung[];
} | {
  readonly level: 'organization';
  readonly tenant: string;
  readonly organization: string;
  readonly rungs?: readonly StorageRung[];
};
/** The rungs a table's rows may sit at, weakest first: `global < tenant < organization`. */
export type StorageRung = 'global' | 'tenant' | 'organization';
export interface StorageIndex {
  readonly name: string;
  readonly columns: readonly string[];
  readonly unique: boolean;
}
export type ReferenceAction = 'NO ACTION' | 'RESTRICT' | 'CASCADE' | 'SET NULL';
export interface StorageReference {
  readonly name: string;
  readonly columns: readonly string[];
  readonly target: string;
  readonly targetColumns: readonly string[];
  readonly onDelete: ReferenceAction;
  readonly onUpdate: ReferenceAction;
}
export interface EntityMapping {
  readonly table: string;
  readonly scope: StorageScope;
  readonly columns: readonly StorageColumn[];
  readonly primary: readonly string[];
  readonly indexes: readonly StorageIndex[];
  readonly references: readonly StorageReference[];
}
/** The declared rungs and scope columns as one value, for the binding a driver is about to create. */
export declare function scopeSpec(scope: StorageScope): {
  readonly level: StorageRung;
  readonly rungs: readonly StorageRung[];
  readonly columns: {
    readonly tenant?: string;
    readonly organization?: string;
  };
};
/** Snapshot a host declaration without importing a driver, evaluating SQL or creating a table. */
export declare function defineEntityMapping(input: EntityMapping): EntityMapping;
/** Resolve physical references across the selected modules before any ORM creates metadata. */
export declare function defineEntityCatalog(inputs: readonly EntityMapping[]): readonly EntityMapping[];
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
export declare function typeOrmDriver<Manager>(source: TypeOrmSource<Manager>): TransactionDriver<Manager>;
/** Use the root manager only to obtain a fresh identity map for each transaction. */
export declare function mikroOrmDriver<Manager>(source: MikroOrmSource<Manager>, dialect: TransactionDriver<Manager>['dialect']): TransactionDriver<Manager>;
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
  bind<Row extends OrganizationEntity>(level: 'organization', factory: (manager: Manager) => PersistenceAdapter<Row>): RepositoryBinding<Row>;
  bind<Row extends TenantEntity>(level: 'tenant', factory: (manager: Manager) => PersistenceAdapter<Row>): RepositoryBinding<Row>;
  /** A rung binding names the declaration its mapping made (`scopeSpec(mapping.scope)`), so a consumer cannot
        choose a rung the table does not have. `global` is reachable through this overload and nothing else. */
  bind<Row extends RungEntity>(level: ScopeRung, factory: (manager: Manager) => ScopedPersistenceAdapter<Row>, spec: ScopeSpec): RepositoryBinding<Row>;
  transaction<T>(context: ExecutionContext, work: (unit: UnitOfWork) => Promise<T>, existing?: UnitOfWork): Promise<T>;
}
export declare const ORM_HOST: unique symbol;
export declare function createOrmHost<Manager>({ driver, outbox }: OrmOptions<Manager>): OrmHost<Manager>;
export interface AsyncOrmOptions<Manager> extends Pick<ModuleMetadata, 'imports'>, Pick<FactoryProvider<OrmOptions<Manager>>, 'useFactory' | 'inject'> {}
export declare class OrmHostModule {
  static forRoot<Manager>(options: OrmOptions<Manager>): DynamicModule;
  static forRootAsync<Manager>({ imports, inject, useFactory }: AsyncOrmOptions<Manager>): DynamicModule;
}
export {};
```

## dist/index.d.ts

```ts
import { DynamicModule, FactoryProvider, ModuleMetadata } from "@nestjs/common";
import { ExecutionContext } from "@ever-co/nestjs-context";
import { DomainEvent, EventOutbox } from "@ever-co/nestjs-events";
import { Branches, FieldMap, OrganizationEntity, PersistenceAdapter, RungEntity, ScopeRung, ScopeSpec, ScopedPersistenceAdapter, TenantEntity } from "@ever-co/nestjs-tenancy";
/** Storage metadata for ordinary scalar tables. The ORM adapter resolves names during bootstrap. */
interface Field {
  readonly name: string;
  readonly nullable: boolean;
}
export type StorageColumn = Field & ({
  readonly type: 'varchar';
  readonly length?: number;
} | {
  readonly type: 'integer' | 'text';
} | {
  readonly type: 'jsonb' | 'json' | 'simple-json';
} | {
  readonly type: 'boolean';
  readonly default?: boolean;
} | {
  readonly type: 'datetime' | 'timestamp';
  readonly default?: 'now';
} | {
  readonly type: 'decimal';
  readonly precision: number;
  readonly scale: number;
});
export type StorageScope = {
  readonly level: 'global';
} | {
  readonly level: 'tenant';
  readonly tenant: string;
  readonly rungs?: readonly StorageRung[];
} | {
  readonly level: 'organization';
  readonly tenant: string;
  readonly organization: string;
  readonly rungs?: readonly StorageRung[];
};
/** The rungs a table's rows may sit at, weakest first: `global < tenant < organization`. */
export type StorageRung = 'global' | 'tenant' | 'organization';
export interface StorageIndex {
  readonly name: string;
  readonly columns: readonly string[];
  readonly unique: boolean;
}
export type ReferenceAction = 'NO ACTION' | 'RESTRICT' | 'CASCADE' | 'SET NULL';
export interface StorageReference {
  readonly name: string;
  readonly columns: readonly string[];
  readonly target: string;
  readonly targetColumns: readonly string[];
  readonly onDelete: ReferenceAction;
  readonly onUpdate: ReferenceAction;
}
export interface EntityMapping {
  readonly table: string;
  readonly scope: StorageScope;
  readonly columns: readonly StorageColumn[];
  readonly primary: readonly string[];
  readonly indexes: readonly StorageIndex[];
  readonly references: readonly StorageReference[];
}
/** The declared rungs and scope columns as one value, for the binding a driver is about to create. */
export declare function scopeSpec(scope: StorageScope): {
  readonly level: StorageRung;
  readonly rungs: readonly StorageRung[];
  readonly columns: {
    readonly tenant?: string;
    readonly organization?: string;
  };
};
/** Snapshot a host declaration without importing a driver, evaluating SQL or creating a table. */
export declare function defineEntityMapping(input: EntityMapping): EntityMapping;
/** Resolve physical references across the selected modules before any ORM creates metadata. */
export declare function defineEntityCatalog(inputs: readonly EntityMapping[]): readonly EntityMapping[];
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
export declare function typeOrmDriver<Manager>(source: TypeOrmSource<Manager>): TransactionDriver<Manager>;
/** Use the root manager only to obtain a fresh identity map for each transaction. */
export declare function mikroOrmDriver<Manager>(source: MikroOrmSource<Manager>, dialect: TransactionDriver<Manager>['dialect']): TransactionDriver<Manager>;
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
  bind<Row extends OrganizationEntity>(level: 'organization', factory: (manager: Manager) => PersistenceAdapter<Row>): RepositoryBinding<Row>;
  bind<Row extends TenantEntity>(level: 'tenant', factory: (manager: Manager) => PersistenceAdapter<Row>): RepositoryBinding<Row>;
  /** A rung binding names the declaration its mapping made (`scopeSpec(mapping.scope)`), so a consumer cannot
        choose a rung the table does not have. `global` is reachable through this overload and nothing else. */
  bind<Row extends RungEntity>(level: ScopeRung, factory: (manager: Manager) => ScopedPersistenceAdapter<Row>, spec: ScopeSpec): RepositoryBinding<Row>;
  transaction<T>(context: ExecutionContext, work: (unit: UnitOfWork) => Promise<T>, existing?: UnitOfWork): Promise<T>;
}
export declare const ORM_HOST: unique symbol;
export declare function createOrmHost<Manager>({ driver, outbox }: OrmOptions<Manager>): OrmHost<Manager>;
export interface AsyncOrmOptions<Manager> extends Pick<ModuleMetadata, 'imports'>, Pick<FactoryProvider<OrmOptions<Manager>>, 'useFactory' | 'inject'> {}
export declare class OrmHostModule {
  static forRoot<Manager>(options: OrmOptions<Manager>): DynamicModule;
  static forRootAsync<Manager>({ imports, inject, useFactory }: AsyncOrmOptions<Manager>): DynamicModule;
}
export {};
```
