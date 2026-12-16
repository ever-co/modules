// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { createOrmHost, typeOrmDriver, mikroOrmDriver } = require('../dist/index.cjs');

const ctx = {
  tenantId: 'north', actor: { id: 'alice', kind: 'user' },
  permissions: [], locale: 'en', correlationId: 'run',
};

test.each(['synchronize', 'dropSchema', 'migrationsRun'])('refuses %s on a shared data source', key => {
  expect(() => typeOrmDriver({ options: { type: 'postgres', [key]: true } })).toThrow(/schema/);
});

test.each([['postgres', 'postgres'], ['better-sqlite3', 'sqlite'], ['mariadb', 'mysql']])(
  'uses the existing %s source and preserves receiver and identity', async (type, dialect) => {
    const source = {
      options: { type },
      async transaction(fn) { expect(this).toBe(source); return fn('manager'); },
    };
    const driver = typeOrmDriver(source);
    expect(driver.dialect).toBe(dialect);
    expect(driver.connection).toBe(source);
    await expect(driver.transaction(async manager => manager)).resolves.toBe('manager');
  },
);

test('binds a fresh fork to each unit, sharing the underlying connection', async () => {
  const managers = [];
  const connection = {};
  const em = {
    getConnection: () => connection,
    fork: jest.fn(() => {
      const current = {};
      managers.push(current);
      return { transactional: async fn => fn(current) };
    }),
  };
  const driver = mikroOrmDriver({ em }, 'sqlite');
  expect(driver.connection).toBe(connection);
  const host = createOrmHost({ driver, outbox: { enqueue: async () => {} } });
  const seen = [];
  const binding = host.bind('tenant', manager => {
    seen.push(manager);
    return { fields: ['id'], insert: async row => row };
  });
  const work = unit => unit.repository(binding).insert({ id: 1 });
  for (let i = 0; i < 2; i++) {
    await host.transaction(ctx, async unit => {
      await work(unit);
      await host.transaction(ctx, work, unit);
    });
  }
  expect(em.fork).toHaveBeenCalledTimes(2);
  expect(managers[0]).not.toBe(managers[1]);
  expect(seen).toHaveLength(4);
  seen.forEach((manager, i) => expect(manager).toBe(managers[Math.floor(i / 2)]));
});
