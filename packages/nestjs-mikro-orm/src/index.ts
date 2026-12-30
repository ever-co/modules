// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import type { OrmHost, RepositoryBinding } from '@ever-co/nestjs-orm';
import type {
  Branches, FieldMap, OrganizationEntity, PersistenceAdapter, ScopeLevel, TenantEntity,
} from '@ever-co/nestjs-tenancy';

type Constructor<Row> = abstract new (...args: never[]) => Row;
type Target<Row> = Constructor<Row> | { readonly class: Constructor<Row> }
  | { readonly meta: { readonly class: { readonly prototype: Row } } };

export interface MikroOrmMapping<Row extends TenantEntity> {
  readonly entity: Target<Row>;
  readonly fields: readonly Exclude<Extract<keyof Row, string>, 'tenantId' | 'organizationId'>[];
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

function adapter<Row extends TenantEntity>(
  manager: unknown, dialect: OrmHost<unknown>['dialect'], level: ScopeLevel, entity: Target<Row>, fields: readonly string[],
): PersistenceAdapter<Row> {
  assertManager(manager);
  if (!manager.isInTransaction()) throw new Error('Active transaction required');
  const meta = manager.getMetadata(entity);
  if (meta.virtual || meta.embeddable || meta.discriminatorColumn || meta.relations.length) {
    throw new Error('Expected a standalone table');
  }
  const scope = level === 'organization' ? ['tenantId', 'organizationId'] : ['tenantId'];
  const keys = [...meta.primaryKeys];
  if (!scope.every(name => keys.includes(name)) || keys.length <= scope.length ||
      keys.some(key => !scope.includes(key) && !fields.includes(key))) {
    throw new Error('Map the entire scoped composite key');
  }
  if (level === 'tenant' && meta.props.some(prop => [prop.name, ...prop.fieldNames].some(name =>
    name.replaceAll('_', '').toLowerCase() === 'organizationid'))) {
    throw new Error('Organization column requires organization scope');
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
  function checkedRow(row: Row): Row {
    for (const [field, valid] of check) {
      if (!valid(Reflect.get(row, field))) throw new TypeError('Invalid stored value for ' + field);
    }
    return row;
  }
  const where = (branches: Branches) => ({ $or: branches.map(validate) });
  function affected(count: number) {
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('Missing or invalid affected count');
    return count;
  }
  return {
    fields,
    async find(branches) {
      const rows = await manager.find(entity, where(branches), { disableIdentityMap: true }) as Row[];
      for (const row of rows) checkedRow(row);
      return rows;
    },
    async insert(input) {
      const pairs = keys.map(key => {
        const value = input[key];
        if (!Object.hasOwn(input, key) || value == null) throw new TypeError('Missing key ' + key);
        return [key, value] as const;
      });
      const key = Object.fromEntries(pairs);
      await manager.insert(entity, validate(input));
      const row = await manager.findOneOrFail(entity, key, { disableIdentityMap: true }) as Row;
      return checkedRow(row);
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
export function bindMikroOrmRepository<Row extends TenantEntity, Manager>(
  host: OrmHost<Manager>, level: ScopeLevel, mapping: MikroOrmMapping<Row>,
): RepositoryBinding<Row> {
  if (host.kind !== 'mikro-orm') throw new TypeError('Expected a MikroORM host');
  const { entity } = mapping;
  if (!entity || !Array.isArray(mapping.fields)) throw new TypeError('Invalid mapping');
  const fields = Object.freeze([...mapping.fields]);
  if (level === 'organization') {
    return host.bind(level, manager =>
      adapter(manager, host.dialect, level, entity, fields) as PersistenceAdapter<Row & OrganizationEntity>);
  }
  if (level !== 'tenant') throw new TypeError('Invalid scope');
  return host.bind(level, manager => adapter(manager, host.dialect, level, entity, fields));
}
