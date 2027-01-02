// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { postgresCatalog } from './postgres.js';

export interface Column {
  readonly name: string;
  readonly type: string;
  readonly nullable: boolean;
  readonly defaultSql: string | null;
}

export type ConstraintKind = 'primary' | 'unique' | 'foreign' | 'index' | 'check';

export interface Constraint {
  readonly name: string;
  readonly kind: ConstraintKind;
  readonly columns: readonly string[];
  /** Include targets, actions, predicates, expressions and dialect-specific options. */
  readonly definition: string;
}

export interface Table {
  readonly name: string;
  readonly columns: readonly Column[];
  readonly constraints: readonly Constraint[];
}

export type Schema = readonly Table[];

function nameOf(value: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new TypeError('Expected a non-empty name');
  return JSON.stringify(value);
}

function requireArray(value: readonly unknown[]): void {
  if (!Array.isArray(value)) throw new TypeError('Expected a schema collection');
}

/** Include the kind of each path element so a column and an index can share a name. */
function snapshot(schema: Schema): Map<string, string> {
  const values = new Map<string, string>();
  function add(path: string, value: string): void {
    if (values.has(path)) throw new TypeError('Duplicate ' + path);
    values.set(path, value);
  }
  requireArray(schema);
  for (const table of schema) {
    const path = 'table ' + nameOf(table.name);
    add(path, '');
    requireArray(table.columns);
    requireArray(table.constraints);
    for (const column of table.columns) {
      const col = path + ' column ' + nameOf(column.name);
      if (typeof column.type !== 'string' || !column.type || typeof column.nullable !== 'boolean' ||
        (typeof column.defaultSql !== 'string' && column.defaultSql !== null)) {
        throw new TypeError('Incomplete ' + col);
      }
      add(col, JSON.stringify([column.type, column.nullable, column.defaultSql]));
    }
    for (const rule of table.constraints) {
      const key = path + ' constraint ' + nameOf(rule.name);
      requireArray(rule.columns);
      if (!['primary', 'unique', 'foreign', 'index', 'check'].includes(rule.kind) ||
          typeof rule.definition !== 'string') throw new TypeError('Incomplete ' + key);
      for (const column of rule.columns) nameOf(column);
      add(key, JSON.stringify([rule.kind, [...rule.columns], rule.definition]));
    }
  }
  return values;
}

/** Compare normalized physical definitions. Keep SQL literals out of diagnostics. */
export function diffSchemas(expected: Schema, actual: Schema): readonly string[] {
  const before = snapshot(expected);
  const after = snapshot(actual);
  const changes: string[] = [];
  for (const [path, value] of before) {
    if (!after.has(path)) changes.push(path + ' missing');
    else if (after.get(path) !== value) changes.push(path + ' changed');
  }
  for (const path of after.keys()) {
    if (!before.has(path)) changes.push(path + ' extra');
  }
  return Object.freeze(changes.sort());
}

export function assertSameSchema(expected: Schema, actual: Schema): void {
  const changes = diffSchemas(expected, actual);
  if (changes.length) throw new Error('Schema mismatch\n' + changes.join('\n'));
}

function identifier(value: string): void {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
    throw new TypeError('Expected a PostgreSQL identifier');
  }
}

/** Read one explicit set of ordinary PostgreSQL tables through a host query returning rows. */
export async function readPostgresSchema(
  namespace: string,
  tables: 'all' | readonly string[],
  query: (sql: string, values: [string, string[] | null]) => Promise<unknown>,
): Promise<Schema> {
  identifier(namespace);
  const names = new Set<string>();
  if (tables !== 'all') {
    requireArray(tables);
    for (const name of tables) {
      identifier(name);
      names.add(name);
    }
    if (!names.size || names.size !== tables.length) throw new TypeError('Expected distinct table names');
  }
  const rows = await query(postgresCatalog, [namespace, tables === 'all' ? null : [...names]]);
  if (!Array.isArray(rows) || rows.length !== 1 || rows[0]?.namespace !== namespace ||
      !Array.isArray(rows[0].tables)) {
    throw new TypeError('Missing namespace or invalid PostgreSQL catalog response');
  }
  const result: Table[] = [];
  for (const table of rows[0].tables) {
    if (table?.ordinary !== true) throw new TypeError('Unsupported table or index state');
    const { name, columns, constraints } = table;
    if (tables !== 'all' && !names.delete(name)) throw new TypeError('Unexpected PostgreSQL table');
    result.push({ name, columns, constraints });
  }
  if (names.size) throw new TypeError('Missing requested PostgreSQL table');
  snapshot(result);
  return result;
}
