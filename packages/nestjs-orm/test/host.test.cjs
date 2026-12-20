// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { createOrmHost, defineEntityMapping, scopeSpec } = require('../dist/index.cjs');

const rungScope = { level: 'tenant', tenant: 'tenantId', rungs: ['global', 'tenant'] };
const columns = [
  { name: 'tenantId', type: 'varchar', nullable: true },
  { name: 'id', type: 'varchar', nullable: false },
  { name: 'qty', type: 'integer', nullable: false },
];
const mapping = () => defineEntityMapping({
  table: 'install', scope: rungScope, columns, primary: ['id'], indexes: [], references: [],
});
const factory = () => ({
  fields: ['id', 'qty'],
  find: async () => [],
  insert: async values => ({ tenantId: null, ...values }),
  update: async () => 1,
  remove: async () => 1,
});
const host = () => createOrmHost({
  driver: { kind: 'typeorm', dialect: 'sqlite', connection: {}, transaction: async job => job({}) },
  outbox: { enqueue: async () => { throw new Error('unexpected delivery'); } },
});
const context = {
  tenantId: 'north', organizationId: undefined, actor: { id: 'alice', kind: 'user' },
  permissions: [], locale: 'en', correlationId: 'request',
};

test('the host records the declaration with the binding and refuses a rung the table does not have', async () => {
  const instance = host();
  const declared = scopeSpec(mapping().scope);
  // An ordinary two-argument binding is untouched: it gets today's declaration.
  const today = instance.bind('tenant', factory);
  const rung = instance.bind('global', factory, declared);
  expect(() => instance.bind('organization', factory, declared)).toThrow(/not a declared rung/);
  const seen = await instance.transaction(context, unit => ({
    today: Object.keys(unit.repository(today)).sort(),
    rung: Object.keys(unit.repository(rung)).sort(),
  }));
  // Both bindings carry the rung operations; what differs is the declaration recorded with them.
  expect(seen.today).toEqual(['find', 'insert', 'reassign', 'remove', 'update']);
  expect(seen.rung).toEqual(['find', 'insert', 'reassign', 'remove', 'update']);
  const service = { ...context, actor: { id: 'installer', kind: 'service' }, permissions: ['scope:reassign:write'] };
  // A table that declared only its own level has no rung to move to.
  await expect(instance.transaction(service, unit =>
    unit.repository(today).reassign([{ id: 'a' }], 'global', 'scope:reassign:write')))
    .rejects.toThrow(/up a declared rung/);
});

test('the host will not invent the declaration a global binding needs', () => {
  const instance = host(); // a binding made on another host is foreign to this one
  expect(() => instance.bind('global', factory)).toThrow(/needs the mapping scope declaration/);
  expect(() => instance.bind('planet', factory)).toThrow(/Invalid repository binding/);
});
