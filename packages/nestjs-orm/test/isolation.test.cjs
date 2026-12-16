// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { createOrmHost } = require('../dist/index.cjs');

const context = {
  tenantId: 't', organizationId: 'o', actor: { kind: 'user', id: 'a' },
  permissions: ['stock.read'], locale: 'en', correlationId: 'c',
};
const event = {
  scope: { tenantId: 't', organizationId: 'o' }, correlationId: 'c',
  occurredAt: '2026-12-16T00:00:00.000Z', eventId: 'e', version: 1,
  type: 'stock.created', payload: { id: 'i' },
};

function setup(connection = {}, overrides = {}) {
  const manager = {};
  const transaction = jest.fn(async work => work(manager));
  const enqueue = jest.fn(async () => {});
  const driver = { kind: 'typeorm', dialect: 'sqlite', connection, transaction, ...overrides };
  const host = createOrmHost({ driver, outbox: { enqueue } });
  const adapter = {
    fields: ['id', 'name'],
    find: jest.fn(async () => []),
    insert: jest.fn(async row => row),
    update: jest.fn(async () => 1),
    remove: jest.fn(async () => 1),
  };
  const factory = jest.fn(() => adapter);
  const binding = host.bind('organization', factory);
  return { host, binding, transaction, enqueue, manager, adapter, factory };
}

test.each([{ dialect: 'unknown' }, { kind: 'unknown' }, { connection: null }, { transaction: 5 }])(
  'rejects invalid driver at boot %#', overrides => expect(() => setup({}, overrides)).toThrow(),
);

test('snapshots authenticated data before waiting and shares one manager across nested work', async () => {
  const { host, binding, manager, factory, transaction, enqueue, adapter } = setup();
  const mutable = structuredClone(context);
  const input = { ...event, payload: { ...event.payload } };
  const result = host.transaction(mutable, async unit => {
    expect(unit.context).toEqual(context);
    expect(Object.isFrozen(unit.context.actor)).toBe(true);
    expect(unit.manager).toBeUndefined();
    const repo = unit.repository(binding);
    await repo.find([{ id: 'i' }]);
    await repo.update([{ id: 'i' }], { name: 'updated' });
    await repo.remove([{ id: 'i' }]);
    return host.transaction(context, async nested => {
      expect(nested).toBe(unit);
      const inserted = await nested.repository(binding).insert({ id: 'i' });
      const sent = nested.enqueue(input);
      input.payload.id = 'changed';
      await sent;
      return inserted;
    }, unit);
  });
  mutable.tenantId = 'other';
  mutable.actor.id = 'other';
  mutable.permissions.length = 0;
  const stamped = { id: 'i', tenantId: 't', organizationId: 'o' };
  await expect(result).resolves.toEqual(stamped);
  expect(transaction).toHaveBeenCalledTimes(1);
  expect(factory.mock.calls.map(([m]) => m === manager)).toEqual([true, true]);
  expect(enqueue.mock.calls[0][0]).toBe(manager);
  expect(enqueue.mock.calls[0][1]).toEqual(event);
  expect(adapter.find).toHaveBeenCalledWith([stamped]);
  expect(adapter.update).toHaveBeenCalledWith([stamped], { name: 'updated' });
  expect(adapter.remove).toHaveBeenCalledWith([stamped]);
});

test.each([
  { tenantId: 'x' }, { organizationId: undefined }, { organizationId: 'x' }, { locale: 'fr' },
  { correlationId: 'other' }, { actor: { kind: 'user', id: 'b' } },
  { actor: { kind: 'service', id: 'a' } }, { permissions: ['admin.write'] },
])('rejects a changed identity or authority during an active join %#', async patch => {
  const { host } = setup();
  const nested = jest.fn();
  await expect(host.transaction(context, unit =>
    host.transaction({ ...context, ...patch }, nested, unit))).rejects.toThrow(/context mismatch/);
  expect(nested).not.toHaveBeenCalled();
});

test.each([
  { scope: { tenantId: 't' } }, { scope: { tenantId: 'x', organizationId: 'o' } },
  { scope: { tenantId: 't', organizationId: 'else' } }, { correlationId: 'x' }, { payload: { n: NaN } },
])('refuses mismatched and malformed events before calling the outbox %#', async patch => {
  const { host, enqueue } = setup();
  await expect(host.transaction(context, unit => unit.enqueue({ ...event, ...patch }))).rejects.toThrow();
  expect(enqueue).not.toHaveBeenCalled();
});

test('rejects foreign bindings and nested starts before acquiring another lock', async () => {
  const { host, transaction } = setup();
  const foreign = setup();
  await host.transaction(context, async unit => {
    expect(() => unit.repository(foreign.binding)).toThrow(/foreign/);
    await expect(foreign.host.transaction(context, async () => {}, unit)).rejects.toThrow(/foreign/);
    await expect(host.transaction(context, async () => {})).rejects.toThrow(/existing/);
    await expect(foreign.host.transaction(context, async () => {})).rejects.toThrow(/existing/);
  });
  expect(transaction).toHaveBeenCalledTimes(1);
  expect(foreign.transaction).not.toHaveBeenCalled();
  expect(foreign.factory).not.toHaveBeenCalled();
});

test('revokes units and repositories as soon as the callback exits', async () => {
  const { host, binding, enqueue, adapter } = setup();
  const [leaked, repo] = await host.transaction(context, async unit => [unit, unit.repository(binding)]);
  expect(() => leaked.repository(binding)).toThrow(/Inactive/);
  await expect(host.transaction(context, async () => {}, leaked)).rejects.toThrow(/Inactive/);
  await expect(repo.find([{}])).rejects.toThrow(/Inactive/);
  await expect(repo.insert({ id: 'a' })).rejects.toThrow(/Inactive/);
  await expect(leaked.enqueue(event)).rejects.toThrow(/Inactive/);
  expect(enqueue).not.toHaveBeenCalled();
  expect(adapter.insert).not.toHaveBeenCalled();
  expect(adapter.find).not.toHaveBeenCalled();
});

test('an unrelated async chain cannot borrow a live transaction', async () => {
  const { host, binding, adapter } = setup();
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const task = host.transaction(context, async unit => {
    entered.resolve(unit.repository(binding));
    await release.promise;
  });
  const repo = await entered.promise;
  await expect(repo.insert({ id: 'a' })).rejects.toThrow(/foreign/);
  release.resolve();
  await expect(task).rejects.toThrow(/foreign/);
  expect(adapter.insert).not.toHaveBeenCalled();
});
