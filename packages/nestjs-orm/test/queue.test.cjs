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

const createHost = (connection, dialect = 'sqlite', enqueue = async () => {}) => createOrmHost({
  driver: { kind: 'mikro-orm', dialect, connection, transaction: async work => work({}) },
  outbox: { enqueue },
});

test('one SQLite queue spans host instances, survives rejection and leaves other connections independent', async () => {
  const connection = {};
  const entered = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const order = [];
  const first = createHost(connection).transaction(context, async () => {
    order.push('entered');
    entered.resolve();
    await finish.promise;
    order.push('failed');
    throw new Error('interrupted');
  });
  await entered.promise;
  const second = createHost(connection).transaction(context, async () => order.push('second'));
  const third = createHost(connection).transaction(context, async () => order.push('third'));
  await createHost({}).transaction(context, async () => order.push('independent'));
  expect(order).toEqual(['entered', 'independent']);
  finish.resolve();
  await expect(first).rejects.toThrow('interrupted');
  await Promise.all([second, third]);
  expect(order).toEqual(['entered', 'independent', 'failed', 'second', 'third']);
});

test.each(['postgres', 'mysql'])('does not impose a SQLite queue on a %s pool', async dialect => {
  const host = createHost({}, dialect);
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const first = host.transaction(context, async () => {
    started.resolve();
    return release.promise;
  });
  await started.promise;
  await host.transaction(context, async () => release.resolve(1));
  await expect(first).resolves.toBe(1);
});

test('drains detached writes before rollback and before letting another transaction run', async () => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const order = [];
  const host = createHost({}, 'sqlite', async () => {
    entered.resolve();
    await release.promise;
    order.push('drained');
  });
  const first = host.transaction(context, async unit => { void unit.enqueue(event); });
  await entered.promise;
  const next = host.transaction(context, async () => order.push('next'));
  await Promise.resolve();
  expect(order).toEqual([]);
  release.resolve();
  await expect(first).rejects.toThrow(/Unfinished/);
  await next;
  expect(order).toEqual(['drained', 'next']);
});
