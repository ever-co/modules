// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { createScopedRepository } = require('../dist/index.cjs');

const context = {
  tenantId: 'north', organizationId: 'west', actor: { id: 'user', kind: 'user' },
  permissions: [], locale: 'en', correlationId: 'request',
};
const tenant = { ...context, organizationId: undefined };
function setup(level = 'organization') {
  const adapter = {
    fields: ['id', 'name', 'enabled', 'qty'],
    find: jest.fn(async () => []),
    insert: jest.fn(async values => values),
    update: jest.fn(async () => 1),
    remove: jest.fn(async () => 1),
  };
  return { adapter, repo: createScopedRepository(level, adapter) };
}

test.each(['', undefined, 'account', 'TENANT'])('rejects invalid level %p', level => {
  expect(() => createScopedRepository(level, { fields: ['id'] })).toThrow();
});

test.each([[], ['TenantId'], ['organizationId'], ['id', 'ID'], ['a.b'], ['constructor'], ['__proto__']])(
  'refuses ambiguous field mappings %#', (...fields) => {
    expect(() => createScopedRepository('tenant', { fields })).toThrow();
  },
);

test('snapshots allowlist and every OR branch before dispatch', async () => {
  const { adapter, repo } = setup();
  const branches = [{ tenantId: 'north', id: 'a' }, { organizationId: 'west', enabled: false }];
  adapter.fields.push('extra');
  await repo.find(context, branches);
  branches[0].id = 'changed';
  const [submitted] = adapter.find.mock.calls[0];
  expect(submitted).toEqual([
    { id: 'a', tenantId: 'north', organizationId: 'west' },
    { enabled: false, tenantId: 'north', organizationId: 'west' },
  ]);
  expect(Object.isFrozen(submitted)).toBe(true);
  expect(submitted.every(Object.isFrozen)).toBe(true);
  await expect(repo.find(context, [{ extra: true }])).rejects.toThrow();
  expect(adapter.find).toHaveBeenCalledTimes(1);
});

test.each([tenant, { ...context, tenantId: '' }, { ...context, tenantId: undefined },
  { ...context, organizationId: null }, { ...context, organizationId: ' west' }, null])(
  'organization operations require both trusted IDs %#', async ctx => {
    const { repo, adapter } = setup();
    await expect(repo.find(ctx, [{}])).rejects.toThrow();
    await expect(repo.insert(ctx, { id: 1 })).rejects.toThrow();
    await expect(repo.update(ctx, [{ id: 1 }], { qty: 1 })).rejects.toThrow();
    await expect(repo.remove(ctx, [{ id: 1 }])).rejects.toThrow();
    for (const op of ['find', 'insert', 'remove', 'update']) expect(adapter[op]).not.toHaveBeenCalled();
  },
);

test('tenant-wide data has no organization column or fallback from an organization repository', async () => {
  const { repo, adapter } = setup('tenant');
  await repo.find(context, [{}]);
  expect(adapter.find).toHaveBeenCalledWith([{ tenantId: 'north' }]);
  await expect(repo.insert(tenant, { id: 1 })).resolves.toEqual({ id: 1, tenantId: 'north' });
  await expect(repo.find(context, [{ organizationId: 'west' }])).rejects.toThrow();
  await expect(repo.find(tenant, [{ organizationId: undefined }])).rejects.toThrow();
});

test.each([
  { tenantId: 'other' }, { organizationId: 'other' }, { tenantId: undefined },
  { organizationId: null }, { name: undefined }, { qty: Infinity }, { qty: NaN }, { id: { eq: 1 } },
  { name: ['bob'] }, { name: () => 'x' }, { $or: [] }, { TenantId: 'other' },
  { [Symbol('id')]: 1 }, JSON.parse('{"__proto__":"bad"}'), Object.create({ id: 1 }),
  Object.defineProperty({}, 'id', { value: 1 }), new Date(),
])('rejects malformed or contradictory fields before all adapter calls %#', async fields => {
  const { adapter, repo } = setup();
  const branches = [{ id: 1 }, fields];
  await expect(repo.find(context, branches)).rejects.toThrow();
  await expect(repo.insert(context, fields)).rejects.toThrow();
  await expect(repo.update(context, branches, { name: 'new' })).rejects.toThrow();
  await expect(repo.update(context, [{ id: 1 }], fields)).rejects.toThrow();
  await expect(repo.remove(context, branches)).rejects.toThrow();
  for (const op of ['find', 'insert', 'remove', 'update']) expect(adapter[op]).not.toHaveBeenCalled();
});

test('rejects getters without evaluating them', async () => {
  const getter = jest.fn(() => 'north');
  const data = Object.defineProperty({}, 'tenantId', { enumerable: true, get: getter });
  await expect(setup().repo.find(context, [data])).rejects.toThrow();
  expect(getter).not.toHaveBeenCalled();
});

test('allows explicit null writes but never delegates an ambiguous null equality filter', async () => {
  const { repo, adapter } = setup();
  await expect(repo.find(context, [{ name: null }])).rejects.toThrow();
  await repo.update(context, [{ id: 0 }], { tenantId: 'north', organizationId: 'west', name: null });
  expect(adapter.update).toHaveBeenCalledWith([{ id: 0, tenantId: 'north', organizationId: 'west' }], { name: null });
  expect(Object.isFrozen(adapter.update.mock.calls[0][1])).toBe(true);
});

test.each([[[]], [Array(1)], [[{}]], [[{ id: 1 }, { tenantId: 'north' }]], [[{ organizationId: 'west' }]]])(
  'refuses mutations with even one unqualified branch %#', async branches => {
    const { repo, adapter } = setup();
    await expect(repo.update(context, branches, { qty: 2 })).rejects.toThrow();
    await expect(repo.remove(context, branches)).rejects.toThrow();
    expect(adapter.update).not.toHaveBeenCalled();
    expect(adapter.remove).not.toHaveBeenCalled();
  },
);

test('rejects empty or scope-only writes and rejects out-of-scope adapter results', async () => {
  const { repo, adapter } = setup();
  await expect(repo.insert(context, {})).rejects.toThrow();
  await expect(repo.update(context, [{ id: 1 }], { tenantId: 'north' })).rejects.toThrow();
  adapter.find.mockResolvedValueOnce([{ tenantId: 'north', organizationId: 'east' }]);
  adapter.insert.mockResolvedValueOnce({ tenantId: 'south', organizationId: 'west' });
  await expect(repo.find(context, [{}])).rejects.toThrow(/outside scope/);
  await expect(repo.insert(context, { name: 'entry' })).rejects.toThrow(/outside scope/);
});
