// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { diffSchemas, assertSameSchema } = require('../dist/index.cjs');

test.each([
  [2,0,"type"],
  [2,1,"nullable"],
  [3,0,"defaultSql"],
  [3,1,"type"],
  [3,2,"nullable"],
  [5,0,"type"],
  [5,2,"nullable"],
  [5,4,"defaultSql"],
  [7,0,"nullable"],
  [7,3,"type"],
  [7,6,"defaultSql"],
  [11,0,"type"],
  [11,5,"nullable"],
  [40,39,"defaultSql"],
])('isolate one change among %i columns at %i in %s', (count, index, field) => {
  const columns = Array.from({length: count}, (_, i) => ({
    name: 'field_' + i, type: 'text', nullable: true, defaultSql: null,
  }));
  const schema = items => [{ name: 'items', columns: items, constraints: [] }];
  const before = schema(columns);
  const after = schema(columns.map(column => ({ ...column })).reverse());
  assertSameSchema(before, after);
  const target = after[0].columns[count - 1 - index];
  target[field] = { type: 'integer', nullable: false, defaultSql: '1234567' }[field];
  const changes = diffSchemas(before, after);
  expect(changes).toHaveLength(1);
  expect(changes[0]).toContain(target.name);
  expect(changes[0]).not.toContain('1234567');
  expect(diffSchemas(after, before)).toEqual(changes);
  expect(() => assertSameSchema(before, after)).toThrow();
});
