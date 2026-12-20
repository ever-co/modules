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

/** One test on a column this mapping declares. A covering predicate is a conjunction of these tests: the index covers exactly the rows meeting every one of them. */
export type IndexTest =
  | { readonly column: string; readonly op: 'is-null' | 'is-not-null' }
  | { readonly column: string; readonly op: 'eq' | 'not-eq'; readonly value: string | number | boolean }
  | { readonly column: string; readonly op: 'in' | 'not-in'; readonly values: readonly (string | number | boolean)[] };

export interface StorageIndex {
  readonly name: string;
  readonly columns: readonly string[];
  readonly unique: boolean;
  /** Absent: the index covers every row. Present: a non-empty conjunction, and the index is partial. */
  readonly where?: readonly IndexTest[];
}

/** The dialect an index declaration is rendered for. Same names the transaction drivers report. */
export type IndexDialect = 'postgres' | 'mysql' | 'sqlite';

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

  // A literal in a covering predicate is one value of the column's declared storage type; the host writes
  // boolean, integer and short status-string literals and never a decimal or a timestamp comparison.
  const literal = (value: unknown, field: StorageColumn): string | number | boolean => {
    check(field.type === 'varchar' || field.type === 'text' || field.type === 'integer' ||
      field.type === 'boolean', 'index predicate value');
    if (field.type === 'integer') {
      check(typeof value === 'number' && Number.isSafeInteger(value), 'index predicate value');
      return value;
    }
    if (field.type === 'boolean') {
      check(typeof value === 'boolean', 'index predicate value');
      return value;
    }
    check(typeof value === 'string', 'index predicate value');
    return value;
  };
  const covering = (index: StorageIndex): readonly IndexTest[] | undefined => {
    if (index.where === undefined) return undefined;
    check(Array.isArray(index.where), 'index predicate');            // never SQL text, never an object, never a string
    check(index.where.length > 0, 'empty index predicate');          // "covers every row" is written by omitting where
    const ops: IndexTest['op'][] = ['is-null', 'is-not-null', 'eq', 'not-eq', 'in', 'not-in'];
    return list(index.where, test => {
      record(test, ['column', 'op'], ['value', 'values']);
      check(ops.includes(test.op), 'index predicate op');            // no OR, no NOT(...), no LIKE, no BETWEEN, no cast
      const column = name(test.column);                              // an expression column is never a declared one
      check(fields.has(column), 'unknown column');
      const field = fields.get(column)!;
      const hasValue = Object.hasOwn(test, 'value');
      const hasValues = Object.hasOwn(test, 'values');
      if (test.op === 'is-null' || test.op === 'is-not-null') {
        check(!hasValue && !hasValues, 'index predicate value');
        return Object.freeze({ column, op: test.op });
      }
      if (test.op === 'eq' || test.op === 'not-eq') {
        check(hasValue && !hasValues, 'index predicate value');
        return Object.freeze({ column, op: test.op, value: literal(test.value, field) });
      }
      check(hasValues && !hasValue, 'index predicate value');
      check(Array.isArray(test.values) && test.values.length > 0, 'index predicate values');
      return Object.freeze({ column, op: test.op, values: list(test.values, value => literal(value, field), true) });
    }, true);
  };

  const constraints = new Set<string>();
  const indexes = list(input.indexes, index => {
    record(index, ['name', 'columns', 'unique'], ['where']);
    name(index.name, constraints);
    check(typeof index.unique === 'boolean', 'index uniqueness');
    const columns = keys(index.columns);
    const where = covering(index);
    return Object.freeze(where === undefined ? { ...index, columns } : { ...index, columns, where });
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

function refuse(what: string): never {
  throw new TypeError('Unsupported index ' + what);
}

function quoted(value: string): string {
  return '"' + name(value) + '"';
}

function literalSql(value: unknown): string {
  if (typeof value === 'string') return "'" + value.replaceAll("'", "''") + "'";
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) refuse('predicate value ' + String(value));
    return String(value);
  }
  if (typeof value !== 'boolean') refuse('predicate value ' + String(value));
  return value ? 'true' : 'false';
}

function testSql(test: IndexTest): string {
  if (test === null || typeof test !== 'object') refuse('predicate test');
  const column = quoted(test.column);
  switch (test.op) {
    case 'is-null': return column + ' IS NULL';
    case 'is-not-null': return column + ' IS NOT NULL';
    case 'eq': return column + ' = ' + literalSql(test.value);
    case 'not-eq': return column + ' <> ' + literalSql(test.value);
    case 'in':
    case 'not-in': {
      if (!Array.isArray(test.values) || test.values.length === 0) refuse('predicate values of ' + test.column);
      return column + (test.op === 'in' ? ' IN (' : ' NOT IN (') + list(test.values, literalSql, true).join(', ') + ')';
    }
    default: refuse('predicate op');
  }
}

/**
 * The statement a migration must run for one declared index in one dialect, so a comparison can match the
 * declaration against the schema. The kit runs nothing and creates nothing: rendering is the text to compare,
 * and an index whose predicate the dialect cannot build is reported there, never rendered as the plain index.
 */
export function indexDdl(mapping: EntityMapping, index: StorageIndex, dialect: IndexDialect): string {
  if (dialect !== 'postgres' && dialect !== 'mysql' && dialect !== 'sqlite') refuse('dialect ' + String(dialect));
  if (typeof index.unique !== 'boolean') refuse('uniqueness of ' + index.name);
  const where = index.where;
  if (where !== undefined && (!Array.isArray(where) || where.length === 0)) refuse('predicate of ' + index.name);
  // MySQL has no partial index: the host's MySQL sections declare 187 unique constraints and 0 carry a predicate.
  if (where !== undefined && dialect === 'mysql') {
    refuse('dialect mysql: ' + index.name + ' is partial and no partial index is buildable in that dialect');
  }
  return 'CREATE ' + (index.unique ? 'UNIQUE ' : '') + 'INDEX ' + quoted(index.name) + ' ON ' + quoted(mapping.table) +
    ' (' + list(index.columns, quoted, true).join(', ') + ')' +
    (where === undefined ? '' : ' WHERE ' + list(where, testSql, true).join(' AND '));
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
      // A partial index covers only some rows, so it states no uniqueness rule for the rest and cannot back a
      // foreign key in any dialect: PostgreSQL and SQLite both refuse the schema (measured: SQLite answers
      // `foreign key mismatch`). Only a covering index — the primary key or an unpredicated unique index — may.
      check(sameOrder(target.primary, ref.targetColumns) ||
        target.indexes.some(index => index.unique && index.where === undefined &&
          sameOrder(index.columns, ref.targetColumns)),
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
