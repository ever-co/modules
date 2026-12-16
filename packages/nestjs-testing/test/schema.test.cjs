// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
const { diffSchemas, assertSameSchema } = require('../dist/index.cjs');

describe('diffSchemas', () => {
  const makeTable = (name, columns = [], constraints = []) => ({ name, columns, constraints });
  const col = (name, type = 'text', nullable = true, defaultSql = null) => ({ name, type, nullable, defaultSql });

  test('returns empty array for identical schemas', () => {
    const t1 = makeTable('users', [col('id', 'int', false)], [{ name: 'pk', kind: 'primary', columns: ['id'], definition: '' }]);
    expect(diffSchemas([t1], [t1])).toEqual([]);
  });

  test('ignores table order', () => {
    const a = makeTable('a');
    const b = makeTable('b');
    expect(diffSchemas([a, b], [b, a])).toEqual([]);
  });

  test('ignores column order', () => {
    const t1 = makeTable('t', [col('x'), col('y')]);
    const t2 = makeTable('t', [col('y'), col('x')]);
    expect(diffSchemas([t1], [t2])).toEqual([]);
  });

  test('detects missing table', () => {
    const expected = [makeTable('a'), makeTable('b')];
    const actual = [makeTable('a')];
    const result = diffSchemas(expected, actual);
    expect(result.length).toBeGreaterThan(0);
    expect(result.some(s => s.includes('missing'))).toBe(true);
  });

  test('detects extra table', () => {
    const expected = [makeTable('a')];
    const actual = [makeTable('a'), makeTable('b')];
    const result = diffSchemas(expected, actual);
    expect(result.length).toBeGreaterThan(0);
    expect(result.some(s => s.includes('extra'))).toBe(true);
  });

  test('detects changed column type', () => {
    const expected = [makeTable('t', [col('id', 'int')])];
    const actual = [makeTable('t', [col('id', 'text')])];
    expect(diffSchemas(expected, actual).length).toBeGreaterThan(0);
  });

  test('distinguishes null from "NULL" string in defaultSql', () => {
    const expected = [makeTable('t', [col('c', 'text', true, null)])];
    const actual = [makeTable('t', [col('c', 'text', true, 'NULL')])];
    expect(diffSchemas(expected, actual).length).toBeGreaterThan(0);
  });

  test('constraint member order matters', () => {
    const c1 = { name: 'fk', kind: 'foreign', columns: ['a', 'b'], definition: '' };
    const c2 = { name: 'fk', kind: 'foreign', columns: ['b', 'a'], definition: '' };
    const expected = [makeTable('t', [], [c1])];
    const actual = [makeTable('t', [], [c2])];
    expect(diffSchemas(expected, actual).length).toBeGreaterThan(0);
  });

  test('ignores constraint order in collection', () => {
    const c1 = { name: 'idx1', kind: 'index', columns: ['a'], definition: '' };
    const c2 = { name: 'idx2', kind: 'index', columns: ['b'], definition: '' };
    const expected = [makeTable('t', [], [c1, c2])];
    const actual = [makeTable('t', [], [c2, c1])];
    expect(diffSchemas(expected, actual)).toEqual([]);
  });

  test('throws on duplicate table names in expected', () => {
    const dup = [makeTable('a'), makeTable('a')];
    expect(() => diffSchemas(dup, [])).toThrow();
  });

  test('throws on duplicate column names in a table', () => {
    const t = makeTable('t', [col('x'), col('x')]);
    expect(() => diffSchemas([t], [])).toThrow();
  });

  test('handles quoted names and expression indexes', () => {
    const expected = [makeTable('"quoted"', [col('"col"')], [{ name: 'expr_idx', kind: 'index', columns: ['(lower(name))'], definition: '' }])];
    expect(diffSchemas(expected, expected)).toEqual([]);
  });
});

const field = { name: 'id', type: 'text', nullable: false, defaultSql: null };
const index = { name: 'by-id', kind: 'index', columns: ['id'], definition: 'WHERE active' };
const table = { name: 'order', columns: [field], constraints: [index] };

test.each([
  { constraints: [index, index] },
  { columns: [{ ...field, defaultSql: undefined }] },
  { columns: [{ ...field, nullable: 0 }] },
  { constraints: [{ ...index, columns: 'id' }] },
  { constraints: [{ ...index, kind: 'unknown' }] },
  { constraints: [{ ...index, definition: null }] },
  { constraints: [{ ...index, columns: Array(1) }] },
  { name: '' },
])('rejects invalid snapshots on either side %j', error => {
  const invalid = [{ ...table, ...error }];
  expect(() => diffSchemas([], invalid)).toThrow(TypeError);
  expect(() => diffSchemas(invalid, [])).toThrow(TypeError);
});

test('rejects changed predicates and defaults without printing literal data', () => {
  const actual = [{ ...table,
    columns: [{ ...field, defaultSql: "'fixture-value'" }],
    constraints: [{ ...index, definition: 'WHERE archived' }],
  }];
  const diff = diffSchemas([table], actual);
  expect(diff).toEqual(['table "order" column "id" changed', 'table "order" constraint "by-id" changed']);
  expect(Object.isFrozen(diff)).toBe(true);
  expect(() => assertSameSchema([table], actual)).toThrow('Schema mismatch');
  expect(() => assertSameSchema([table], [table])).not.toThrow();
});

test('quoted and dotted names cannot collide', () => {
  const first = { name: 'a', columns: [{ ...field, name: 'b.c' }], constraints: [] };
  const second = { name: 'a.b', columns: [{ ...field, name: 'c' }], constraints: [] };
  expect(diffSchemas([first, second], [second])).toContain('table "a" column "b.c" missing');
});
