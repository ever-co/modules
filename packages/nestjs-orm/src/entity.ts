// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

/** Storage metadata for ordinary scalar tables. The ORM adapter resolves names during bootstrap. */
interface Field {
  readonly name: string;
  readonly nullable: boolean;
}

export type StorageColumn = Field & (
  | { readonly type: 'varchar'; readonly length?: number }
  | { readonly type: 'integer' | 'text' }
  | { readonly type: 'boolean'; readonly default?: boolean }
  | { readonly type: 'datetime' | 'timestamp'; readonly default?: 'now' }
  | { readonly type: 'decimal'; readonly precision: number; readonly scale: number }
);

export type StorageScope =
  | { readonly level: 'global' }
  | { readonly level: 'tenant'; readonly tenant: string }
  | { readonly level: 'organization'; readonly tenant: string; readonly organization: string };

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

function check(valid: boolean, what: string): asserts valid {
  if (!valid) throw new TypeError('Invalid mapping ' + what);
}

// Accept data records only. Unknown options such as an index predicate must never disappear silently.
function record(input: object, required: string[], optional: string[] = []): void {
  check(input !== null && typeof input === 'object', 'record');
  const prototype = Object.getPrototypeOf(input);
  check(prototype === Object.prototype || prototype === null, 'record');
  const keys = new Set([...required, ...optional]);
  check(required.every(key => Object.hasOwn(input, key)), 'missing field');
  for (const key of Reflect.ownKeys(input)) {
    const field = Object.getOwnPropertyDescriptor(input, key);
    check(typeof key === 'string' && keys.has(key) && field?.enumerable === true &&
      Object.hasOwn(field, 'value') && field.value !== undefined, 'unsupported field');
  }
}

function name(value: string, seen?: Set<string>): string {
  check(typeof value === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value) &&
    !Object.hasOwn(Object.prototype, value), 'identifier');
  const key = value.toLowerCase();
  check(!seen?.has(key), 'duplicate identifier');
  seen?.add(key);
  return value;
}

function list<T, U>(values: readonly T[], map: (value: T) => U, required = false): readonly U[] {
  check(Array.isArray(values) && (!required || values.length > 0), 'list');
  const result: U[] = [];
  for (let i = 0; i < values.length; i++) {
    const element = Object.getOwnPropertyDescriptor(values, i);
    check(element !== undefined && Object.hasOwn(element, 'value'), 'sparse list or accessor');
    result.push(map(element.value));
  }
  return Object.freeze(result);
}

function column(input: StorageColumn, names: Set<string>): StorageColumn {
  record(input, ['name', 'type', 'nullable'], ['default', 'length', 'precision', 'scale']);
  name(input.name, names);
  check(typeof input.nullable === 'boolean', 'nullability');
  const common = ['name', 'type', 'nullable'];
  switch (input.type) {
    case 'varchar':
      record(input, common, ['length']);
      check(input.length === undefined || (Number.isSafeInteger(input.length) && input.length > 0), 'length');
      break;
    case 'decimal':
      record(input, [...common, 'precision', 'scale']);
      check(Number.isSafeInteger(input.precision) && input.precision > 0 &&
        Number.isSafeInteger(input.scale) && input.scale >= 0 && input.scale <= input.precision, 'decimal');
      break;
    case 'boolean':
      record(input, common, ['default']);
      check(input.default === undefined || typeof input.default === 'boolean', 'boolean default');
      break;
    case 'datetime':
    case 'timestamp':
      record(input, common, ['default']);
      check(input.default === undefined || input.default === 'now', 'timestamp default');
      break;
    case 'text':
    case 'integer':
      record(input, common);
      break;
    default: throw new TypeError('Unsupported storage type');
  }
  return Object.freeze({ ...input });
}

/** Snapshot a host declaration without importing a driver, evaluating SQL or creating a table. */
export function defineEntityMapping(input: EntityMapping): EntityMapping {
  record(input, ['table', 'scope', 'columns', 'primary', 'indexes', 'references']);
  const table = name(input.table);
  const names = new Set<string>();
  const columns = list(input.columns, item => column(item, names), true);
  const fields = new Map(columns.map(c => [c.name, c]));
  const keys = (items: readonly string[], local = true): readonly string[] => {
    const seen = new Set<string>();
    return list(items, item => {
      const key = name(item, seen);
      check(!local || fields.has(key), 'unknown column');
      return key;
    }, true);
  };
  const primary = keys(input.primary);
  check(primary.every(key => !fields.get(key)!.nullable), 'nullable primary key');
  const scope = input.scope;
  record(scope, ['level'], ['tenant', 'organization']);
  switch (scope.level) {
    case 'global':
      record(scope, ['level']);
      break;
    case 'tenant':
    case 'organization': {
      const org = scope.level === 'organization';
      record(scope, org ? ['level', 'tenant', 'organization'] : ['level', 'tenant']);
      const scoped = keys(org ? [scope.tenant, scope.organization] : [scope.tenant]);
      check(scoped.every(key => !fields.get(key)!.nullable), 'nullable scope');
      break;
    }
    default: throw new TypeError('Invalid storage scope');
  }

  const constraints = new Set<string>();
  const indexes = list(input.indexes, index => {
    record(index, ['name', 'columns', 'unique']);
    name(index.name, constraints);
    check(typeof index.unique === 'boolean', 'index uniqueness');
    return Object.freeze({ ...index, columns: keys(index.columns) });
  });
  const actions: ReferenceAction[] = ['NO ACTION', 'RESTRICT', 'CASCADE', 'SET NULL'];
  const references = list(input.references, ref => {
    record(ref, ['name', 'columns', 'target', 'targetColumns', 'onDelete', 'onUpdate']);
    name(ref.name, constraints);
    name(ref.target);
    const local = keys(ref.columns);
    const remote = keys(ref.targetColumns, ref.target === table);
    check(local.length === remote.length, 'foreign key arity');
    for (const action of [ref.onDelete, ref.onUpdate]) {
      check(actions.includes(action), 'reference action');
      if (action === 'SET NULL') check(local.every(key => fields.get(key)!.nullable), 'SET NULL');
    }
    return Object.freeze({ ...ref, columns: local, targetColumns: remote });
  });
  return Object.freeze({ table, scope: Object.freeze({ ...scope }), columns, primary, indexes, references });
}

function sameOrder(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

function compatible(left: StorageColumn, right: StorageColumn): boolean {
  if (left.type !== right.type) return false;
  if (left.type === 'varchar' && right.type === 'varchar') return left.length === right.length;
  if (left.type === 'decimal' && right.type === 'decimal') {
    return left.precision === right.precision && left.scale === right.scale;
  }
  return true;
}

/** Resolve physical references across the selected modules before any ORM creates metadata. */
export function defineEntityCatalog(inputs: readonly EntityMapping[]): readonly EntityMapping[] {
  const names = new Set<string>();
  const tables = list(inputs, input => {
    const table = defineEntityMapping(input);
    name(table.table, names);
    return table;
  });
  // SQLite and PostgreSQL share the index namespace across tables in a schema.
  for (const table of tables) for (const index of table.indexes) name(index.name, names);
  const targets = new Map(tables.map(table => [table.table, table]));
  for (const table of tables) {
    for (const ref of table.references) {
      const target = targets.get(ref.target);
      check(target !== undefined, 'missing reference target ' + ref.target);
      check(sameOrder(target.primary, ref.targetColumns) ||
        target.indexes.some(index => index.unique && sameOrder(index.columns, ref.targetColumns)),
        'non-unique reference target ' + ref.name);
      for (const [index, key] of ref.columns.entries()) {
        const local = table.columns.find(c => c.name === key)!;
        const remote = target.columns.find(c => c.name === ref.targetColumns[index])!;
        check(compatible(local, remote), 'incompatible reference fields ' + ref.name);
      }
    }
  }
  return tables;
}
