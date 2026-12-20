// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { IsNull } from 'typeorm';   // already permitted: tools/check-package.mjs records typeorm as an optional
                                    // peer of exactly this package
import type { EntityManager, EntityTarget, FindOptionsWhere, QueryDeepPartialEntity } from 'typeorm';
import type { OrmHost, RepositoryBinding } from '@ever-co/nestjs-orm';
import { defaultScopeSpec, isScopeAbsent } from '@ever-co/nestjs-tenancy';
import type {
  FieldMap, OrganizationEntity, RungEntity, ScopedBranches, ScopedPersistenceAdapter,
  ScopeLevel, ScopeSpec, TenantEntity,
} from '@ever-co/nestjs-tenancy';

export interface TypeOrmMapping<Row extends RungEntity> {
  readonly entity: EntityTarget<Row>;
  /** Scalar property names. Include every local key. Scope is supplied by the host. */
  readonly fields: readonly Exclude<Extract<keyof Row, string>, 'tenantId' | 'organizationId'>[];
  /** The rung declaration the table's mapping made, from `scopeSpec(defineEntityMapping(...).scope)`.
      Absent means the table's own level only, which is every binding the kit issues today. */
  readonly spec?: ScopeSpec;
}

function adapter<Row extends RungEntity>(
  manager: EntityManager, entity: EntityTarget<Row>, fields: readonly string[], spec: ScopeSpec,
): ScopedPersistenceAdapter<Row> {
  const runner = manager.queryRunner;
  if (!runner?.isTransactionActive || runner.isReleased) throw new Error('Active transaction required');
  const repo = manager.getRepository(entity);
  const meta = repo.metadata;
  if (meta.tableType !== 'regular' || meta.relations.length || meta.deleteDateColumn ||
      meta.discriminatorColumn || meta.treeType) throw new Error('Expected a standalone table');
  // The columns come from the declaration, not from the level: a rung table keeps the columns the mapping
  // named even when the binding sits on a weaker rung, and a `global` table may name none.
  const scope = [spec.columns.tenant, spec.columns.organization].filter((name): name is string => name !== undefined);
  const keys = meta.primaryColumns.map(column => column.propertyName);
  // A rung column is nullable, and a nullable column can never be a key part (the kit refuses a nullable
  // primary key in `entity.ts`, this adapter refuses a null key part on insert below). The key must still
  // carry every scope column that cannot be null, and at least one part that is not a scope column.
  const nullable = (name: string): boolean =>
    meta.columns.some(column => column.propertyName === name && column.isNullable);
  const keyScope = scope.filter(name => !nullable(name));
  const rungScope = scope.filter(name => nullable(name));
  if (!keyScope.every(name => keys.includes(name)) || rungScope.some(name => keys.includes(name)) ||
      keys.length <= keyScope.length || keys.some(key => !scope.includes(key) && !fields.includes(key))) {
    throw new Error('Map the entire scoped composite key');
  }
  if (spec.columns.organization === undefined && meta.columns.some(column =>
    [column.propertyName, column.databaseName].some(name => name.replaceAll('_', '').toLowerCase() === 'organizationid'))) {
    throw new Error('Organization column requires an organization binding');
  }

  const physical = new Set<string>();
  const check = new Map<string, (value: unknown) => boolean>();
  for (const field of [...scope, ...fields]) {
    const matches = meta.columns.filter(column => column.propertyName === field);
    const column = matches[0];
    if (matches.length !== 1 || !column || column.propertyPath !== field ||
        column.embeddedMetadata || column.relationMetadata || column.transformer ||
        column.isVirtual || column.isVirtualProperty || column.isGenerated || column.asExpression ||
        column.isCreateDate || column.isUpdateDate || column.isVersion ||
        !column.isInsert || !column.isSelect || (!column.isPrimary && !column.isUpdate)) {
      throw new Error('Expected a writable scalar column for ' + field);
    }
    const name = column.databaseName.toLowerCase();
    if (physical.has(name)) throw new Error('Ambiguous physical column');
    physical.add(name);
    if (column.isPrimary && column.isNullable) throw new Error('Nullable primary key');
    const type = column.type;
    const valid = type === String || ['varchar', 'text', 'uuid', 'character varying'].includes(String(type))
      ? (value: unknown) => typeof value === 'string'
      : type === Boolean || type === 'boolean' || type === 'bool'
        ? (value: unknown) => typeof value === 'boolean'
        : type === Number || type === 'integer' || type === 'int' || type === 'smallint'
          ? (value: unknown) => Number.isSafeInteger(value)
          : undefined;
    if (!valid) throw new Error('Unsupported scalar type for ' + field);
    check.set(field, value => {
      if (value === null) return column.isNullable;
      if (type === 'uuid') {
        return typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
      }
      return valid(value);
    });
    if (scope.includes(field)) {
      if (column.type !== String && !['varchar', 'text', 'uuid', 'character varying'].includes(String(column.type))) {
        throw new Error('Expected a textual scope key');
      }
      const collation = column.collation?.toLowerCase();
      const dialect = manager.dataSource.options.type;
      if (dialect === 'mysql' || dialect === 'mariadb') {
        if (!collation?.endsWith('_bin')) throw new Error('Explicit binary scope collation required');
      } else if (collation && !['binary', 'c', 'posix'].includes(collation)) {
        throw new Error('Unexpected scope collation');
      }
    }
  }

  // The host validates every field and stamps scope on every branch. Pass copied
  // objects to the driver. Never interpolate caller-supplied names into SQL.
  function validate(input: FieldMap) {
    for (const [field, value] of Object.entries(input)) {
      if (!check.get(field)?.(value)) throw new TypeError('Invalid value for ' + field);
    }
  }
  function where(branches: ScopedBranches): FindOptionsWhere<Row>[] {
    return branches.map(branch => {
      const where: Record<string, unknown> = {};
      // The value gate runs before the translation, so it must meet the kit's marker first: a declared
      // absence is legal only on a declared scope column that the mapping made nullable, exactly the column
      // whose gate already accepts a null.
      for (const [key, value] of Object.entries(branch)) {
        if (isScopeAbsent(value)) {
          if (!scope.includes(key) || !check.get(key)?.(null)) throw new TypeError('Invalid value for ' + key);
          where[key] = IsNull();
          continue;
        }
        if (!check.get(key)?.(value)) throw new TypeError('Invalid value for ' + key);
        where[key] = value;
      }
      return where as FindOptionsWhere<Row>;
    });
  }
  function affected(count: number | null | undefined): number {
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
      throw new Error('Missing or invalid affected count');
    }
    return count;
  }
  function values(input: FieldMap): QueryDeepPartialEntity<Row> {
    validate(input);
    const copy: QueryDeepPartialEntity<Row> = {};
    return Object.assign(copy, input);
  }
  return {
    fields,
    find: branches => repo.findBy(where(branches)),
    async insert(input) {
      const pairs = keys.map(key => {
        const value = input[key];
        if (!Object.hasOwn(input, key) || value == null) throw new TypeError('Missing key ' + key);
        return [key, value] as const;
      });
      const key = Object.fromEntries(pairs) as FindOptionsWhere<Row>;
      await repo.insert(values(input));
      return repo.findOneByOrFail(key);
    },
    async update(branches, input) {
      if (keys.some(key => Object.hasOwn(input, key))) throw new TypeError('Immutable primary key');
      const result = await repo.createQueryBuilder().update(entity).set(values(input))
        .where(where(branches)).execute();
      return affected(result.affected);
    },
    async remove(branches) {
      const result = await repo.createQueryBuilder().delete().from(entity).where(where(branches)).execute();
      return affected(result.affected);
    },
  };
}

/** Resolve the selected manager only inside the host transaction. */
export function bindTypeOrmRepository<Row extends OrganizationEntity>(
  host: OrmHost<EntityManager>, level: 'organization', mapping: TypeOrmMapping<Row>,
): RepositoryBinding<Row>;
export function bindTypeOrmRepository<Row extends TenantEntity>(
  host: OrmHost<EntityManager>, level: 'tenant', mapping: TypeOrmMapping<Row>,
): RepositoryBinding<Row>;
export function bindTypeOrmRepository<Row extends RungEntity>(
  host: OrmHost<EntityManager>, level: 'global', mapping: TypeOrmMapping<Row> & { readonly spec: ScopeSpec },
): RepositoryBinding<Row>;
export function bindTypeOrmRepository<Row extends RungEntity>(
  host: OrmHost<EntityManager>, level: ScopeLevel, mapping: TypeOrmMapping<Row>,
): RepositoryBinding<Row> {
  if (host.kind !== 'typeorm') throw new TypeError('Expected a TypeORM host');
  const { entity } = mapping;
  if (!entity || !Array.isArray(mapping.fields)) throw new TypeError('Invalid mapping');
  const fields = Object.freeze([...mapping.fields]);
  // Every binding is issued through the host's rung overload, with the mapping's declaration or today's
  // declaration when the mapping named none. `global` has no default: only a mapping that declares the rung
  // can produce it.
  const declared = mapping.spec;
  if (level === 'global') {
    if (declared === undefined) throw new TypeError('A global binding needs the mapping scope declaration');
    return host.bind(level, manager => adapter(manager, entity, fields, declared), declared);
  }
  const spec = declared ?? defaultScopeSpec(level);
  if (level === 'organization') return host.bind(level, manager => adapter(manager, entity, fields, spec), spec);
  if (level !== 'tenant') throw new TypeError('Invalid scope');
  return host.bind(level, manager => adapter(manager, entity, fields, spec), spec);
}
