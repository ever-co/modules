// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { readPostgresSchema, diffSchemas } = require('../dist/index.cjs');

const table = (name = 'items') => ({
  name, ordinary: true,
  columns: ['a','b'].map(name => ({ name, type: 'text', nullable: false, defaultSql: null })),
  constraints: [{ name: 'ordered', kind: 'index', columns: ['b','a'], definition: 'example' }],
});
const response = (...tables) => [{ namespace: 'sample', tables }];

test('passes identifier values separately in one query and isolates the selection from driver changes', async () => {
  const name = "seller's.stock", namespace = 'with "quotes"';
  const names = [name];
  const query = jest.fn(async (sql, values) => {
    expect(sql).not.toContain(name);
    expect(sql).not.toContain(namespace);
    expect(values).toEqual([namespace, [name]]);
    values[1].pop();
    return [{ namespace, tables: [table(name)] }];
  });
  const result = await readPostgresSchema(namespace, names, query);
  expect(query).toHaveBeenCalledTimes(1);
  expect(names).toEqual([name]);
  expect(result[0].name).toBe(name);
  expect(result[0]).not.toHaveProperty('ordinary');
  expect(result[0].constraints[0].columns).toEqual(['b','a']);
});

test('allows an empty namespace only for an explicit full scan', async () => {
  const run = async (_sql, values) => {
    expect(values).toEqual(['sample', null]);
    return response();
  };
  expect(await readPostgresSchema('sample', 'all', run)).toEqual([]);
});

test('compares the result directly and omits SQL literals from change reports', async () => {
  const before = await readPostgresSchema('sample', 'all', async () => response(table()));
  const after = await readPostgresSchema('sample', ['items'], async () => response(table()));
  after[0].columns[0].defaultSql = "'example literal'";
  after[0].constraints[0].columns.reverse();
  expect(diffSchemas(before, after)).toEqual([
    'table "items" column "a" changed', 'table "items" constraint "ordered" changed',
  ]);
});

test.each([
  ['', 'all'], [null, 'all'], [' ', 'all'], ['db', 'items'], ['db', []], ['db', null],
  ['db', ['x','x']], ['db', [42]], ['db', ['a\0b']], ['db', [' ']],
])('rejects invalid selection %p %p before reading', async (namespace, tables) => {
  const run = jest.fn();
  await expect(readPostgresSchema(namespace, tables, run)).rejects.toThrow(TypeError);
  expect(run).not.toHaveBeenCalled();
});

test.each([
  ['missing namespace', []], ['missing table', response()], ['wrong table', response(table('other'))],
  ['extra table', response(table(), table('extra'))], ['duplicate table', response(table(), table())],
  ['multiple namespaces', [...response(table()), ...response(table())]],
  ['wrong namespace', [{ namespace: 'other', tables: [table()] }]],
  ['incomplete response', { rows: response(table()) }], ['missing collection', [{namespace:'sample'}]],
  ['unknown index state', response({ ...table(), ordinary: false })],
  ['unrecognized constraint', response({ ...table(), constraints: [{name:'x',kind:null,columns:[],definition:'x'}] })],
  ['incomplete column', response({ ...table(), columns: [{name:'a'}] })],
  ['duplicate column', response({ ...table(), columns: [...table().columns, table().columns[0]] })],
])('refuses %s', async (_label, result) => {
  await expect(readPostgresSchema('sample', ['items'], async () => result)).rejects.toThrow(TypeError);
});

test('reports query failure to the caller without returning a partial snapshot', async () => {
  const problem = new Error('transaction ended');
  await expect(readPostgresSchema('sample', 'all', async () => { throw problem; })).rejects.toBe(problem);
});
