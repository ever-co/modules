// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import type { OrmHost, RepositoryBinding } from '@ever-co/nestjs-orm';
import { defaultScopeSpec, isScopeAbsent } from '@ever-co/nestjs-tenancy';
import type {
  FieldMap, OrganizationEntity, RungEntity, ScopedBranches, ScopedPersistenceAdapter,
  ScopeLevel, ScopeSpec, TenantEntity,
} from '@ever-co/nestjs-tenancy';

type Constructor<Row> = abstract new (...args: never[]) => Row;
type Target<Row> = Constructor<Row> | { readonly class: Constructor<Row> }
  | { readonly meta: { readonly class: { readonly prototype: Row } } };

export interface MikroOrmMapping<Row extends RungEntity> {
  readonly entity: Target<Row>;
  readonly fields: readonly Exclude<Extract<keyof Row, string>, 'tenantId' | 'organizationId'>[];
  /** The rung declaration the table's mapping made, from `scopeSpec(defineEntityMapping(...).scope)`.
      Absent means the table's own level only, which is every binding the kit issues today. */
  readonly spec?: ScopeSpec;
}

// Keep serializer and driver types out of the host's public declarations.
interface Property {
  name: string;
  type: string;
  kind: string;
  fieldNames: string[];
  nullable?: boolean;
  primary?: boolean;
  collation?: string;
  autoincrement?: boolean;
  generated?: unknown;
  customType?: unknown;
  embedded?: unknown;
  formula?: unknown;
  persist?: boolean;
  getter?: boolean;
  setter?: boolean;
  lazy?: boolean;
  version?: boolean;
  onCreate?: unknown;
  onUpdate?: unknown;
}
interface Metadata {
  props: Property[];
  relations: unknown[];
  primaryKeys: string[];
  discriminatorColumn?: string;
  virtual?: boolean;
  embeddable?: boolean;
}

interface TransactionManager {
  isInTransaction(): boolean;
  getMetadata(entity: object): Metadata;
  find(entity: object, filter: object, options: object): Promise<unknown[]>;
  findOneOrFail(entity: object, key: object, options: object): Promise<unknown>;
  insert(entity: object, input: object): Promise<unknown>;
  nativeUpdate(entity: object, filter: object, input: object): Promise<number>;
  nativeDelete(entity: object, filter: object): Promise<number>;
}

function assertManager(manager: unknown): asserts manager is TransactionManager {
  const methods = ['isInTransaction', 'getMetadata', 'find', 'findOneOrFail', 'insert', 'nativeUpdate', 'nativeDelete'];
  if (!manager || typeof manager !== 'object' ||
      methods.some(name => typeof Reflect.get(manager, name) !== 'function')) {
    throw new TypeError('Expected a MikroORM transaction manager');
  }
}

function scalar(property: Property, scope: boolean) {
  const type = property.type;
  const text = type === 'string' || type === 'text' || type === 'varchar';
  const integer = ['int', 'integer', 'smallint', 'number'].includes(type);
  if (scope && !text && type !== 'uuid') throw new TypeError('Expected a textual scope key');
  if (!text && !integer && type !== 'boolean' && type !== 'uuid') throw new TypeError('Unsupported scalar type');
  return (value: unknown) => {
    if (value === null) return property.nullable === true;
    if (text) return typeof value === 'string';
    if (integer) return Number.isSafeInteger(value);
    if (type === 'boolean') return typeof value === 'boolean';
    return typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
  };
}

function adapter<Row extends RungEntity>(
  manager: unknown, dialect: OrmHost<unknown>['dialect'], entity: Target<Row>,
  fields: readonly string[], spec: ScopeSpec,
): ScopedPersistenceAdapter<Row> {
  assertManager(manager);
  if (!manager.isInTransaction()) throw new Error('Active transaction required');
  const meta = manager.getMetadata(entity);
  if (meta.virtual || meta.embeddable || meta.discriminatorColumn || meta.relations.length) {
    throw new Error('Expected a standalone table');
  }
  // The columns come from the declaration, not from the level: a rung table keeps the columns the mapping
  // named even when the binding sits on a weaker rung, and a `global` table may name none.
  const scope = [spec.columns.tenant, spec.columns.organization].filter((name): name is string => name !== undefined);
  const keys = [...meta.primaryKeys];
  // A rung column is nullable, and a nullable column can never be a key part (`'Invalid primary key'` below
  // already refuses one). The key must still carry every scope column that cannot be null, and at least one
  // part that is not a scope column.
  const nullable = (name: string): boolean => meta.props.some(prop => prop.name === name && prop.nullable === true);
  const keyScope = scope.filter(name => !nullable(name));
  const rungScope = scope.filter(name => nullable(name));
  if (!keyScope.every(name => keys.includes(name)) || rungScope.some(name => keys.includes(name)) ||
      keys.length <= keyScope.length || keys.some(key => !scope.includes(key) && !fields.includes(key))) {
    throw new Error('Map the entire scoped composite key');
  }
  if (spec.columns.organization === undefined && meta.props.some(prop => [prop.name, ...prop.fieldNames].some(name =>
    name.replaceAll('_', '').toLowerCase() === 'organizationid'))) {
    throw new Error('Organization column requires an organization binding');
  }

  const check = new Map<string, (value: unknown) => boolean>();
  const physical = new Set<string>();
  for (const field of [...scope, ...fields]) {
    const matches = meta.props.filter(item => item.name === field);
    const prop = matches[0];
    const column = prop?.fieldNames?.[0]?.toLowerCase();
    if (matches.length !== 1 || !prop || !column || prop.fieldNames.length !== 1 || prop.kind !== 'scalar' ||
        prop.embedded || prop.customType || prop.autoincrement || prop.generated || prop.formula ||
        prop.persist === false || prop.getter || prop.setter || prop.lazy || prop.version || prop.onCreate || prop.onUpdate) {
      throw new Error('Expected a writable scalar column for ' + field);
    }
    if (physical.has(column)) throw new Error('Ambiguous physical column');
    physical.add(column);
    if (keys.includes(field) && (!prop.primary || prop.nullable)) throw new Error('Invalid primary key');
    if (scope.includes(field)) {
      const collation = prop.collation?.toLowerCase();
      if (dialect === 'mysql') {
        if (!collation?.endsWith('_bin')) throw new Error('Explicit binary scope collation required');
      } else if (collation && !['binary', 'c', 'posix'].includes(collation)) {
        throw new Error('Unexpected scope collation');
      }
    }
    check.set(field, scalar(prop, scope.includes(field)));
  }
  function validate(input: FieldMap) {
    for (const [field, value] of Object.entries(input)) {
      if (!check.get(field)?.(value)) throw new TypeError('Invalid value for ' + field);
    }
    return { ...input };
  }
  // MikroORM's operator for "is null" is a plain null in the `$or` branch, and `scalar()` (`:74`) accepts a
  // null only for a property the mapping declared nullable — which is the rule the mapping PR-1 introduces.
  const where = (branches: ScopedBranches) => ({
    $or: branches.map(branch => validate(Object.fromEntries(
      Object.entries(branch).map(([key, value]) => [key, isScopeAbsent(value) ? null : value]),
    ) as FieldMap)),
  });
  function affected(count: number) {
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('Missing or invalid affected count');
    return count;
  }
  return {
    fields,
    async find(branches) {
      return await manager.find(entity, where(branches), { disableIdentityMap: true }) as Row[];
    },
    async insert(input) {
      const pairs = keys.map(key => {
        const value = input[key];
        if (!Object.hasOwn(input, key) || value == null) throw new TypeError('Missing key ' + key);
        return [key, value] as const;
      });
      const key = Object.fromEntries(pairs);
      await manager.insert(entity, validate(input));
      return await manager.findOneOrFail(entity, key, { disableIdentityMap: true }) as Row;
    },
    async update(branches, input) {
      if (keys.some(key => Object.hasOwn(input, key))) throw new TypeError('Immutable primary key');
      return affected(await manager.nativeUpdate(entity, where(branches), validate(input)));
    },
    async remove(branches) {
      return affected(await manager.nativeDelete(entity, where(branches)));
    },
  };
}

export function bindMikroOrmRepository<Row extends OrganizationEntity, Manager>(
  host: OrmHost<Manager>, level: 'organization', mapping: MikroOrmMapping<Row>,
): RepositoryBinding<Row>;
export function bindMikroOrmRepository<Row extends TenantEntity, Manager>(
  host: OrmHost<Manager>, level: 'tenant', mapping: MikroOrmMapping<Row>,
): RepositoryBinding<Row>;
export function bindMikroOrmRepository<Row extends RungEntity, Manager>(
  host: OrmHost<Manager>, level: 'global', mapping: MikroOrmMapping<Row> & { readonly spec: ScopeSpec },
): RepositoryBinding<Row>;
export function bindMikroOrmRepository<Row extends RungEntity, Manager>(
  host: OrmHost<Manager>, level: ScopeLevel, mapping: MikroOrmMapping<Row>,
): RepositoryBinding<Row> {
  if (host.kind !== 'mikro-orm') throw new TypeError('Expected a MikroORM host');
  const { entity } = mapping;
  if (!entity || !Array.isArray(mapping.fields)) throw new TypeError('Invalid mapping');
  const fields = Object.freeze([...mapping.fields]);
  // Every binding is issued through the host's rung overload, with the mapping's declaration or today's
  // declaration when the mapping named none. `global` has no default: only a mapping that declares the rung
  // can produce it.
  const declared = mapping.spec;
  if (level === 'global') {
    if (declared === undefined) throw new TypeError('A global binding needs the mapping scope declaration');
    return host.bind(level, manager => adapter(manager, host.dialect, entity, fields, declared), declared);
  }
  const spec = declared ?? defaultScopeSpec(level);
  if (level === 'organization') return host.bind(level, manager => adapter(manager, host.dialect, entity, fields, spec), spec);
  if (level !== 'tenant') throw new TypeError('Invalid scope');
  return host.bind(level, manager => adapter(manager, host.dialect, entity, fields, spec), spec);
}
