// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { createOrmHost } = require('../dist/index.cjs');
const { DatabaseSync } = require('node:sqlite');

const context = {
  tenantId: 't', organizationId: 'o', actor: { kind: 'user', id: 'a' },
  permissions: ['stock.read'], locale: 'en', correlationId: 'c',
};
const event = {
  scope: { tenantId: 't', organizationId: 'o' }, correlationId: 'c',
  occurredAt: '2026-12-16T00:00:00.000Z', eventId: 'e', version: 1,
  type: 'stock.created', payload: { id: 'i' },
};

function setup() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE stock (
    tenant TEXT, org TEXT, id TEXT, PRIMARY KEY (tenant, org, id)
  );
  CREATE TABLE outbox (
    tenant TEXT, org TEXT, id TEXT, payload TEXT, PRIMARY KEY (tenant, id)
  );`);
  const control = { fail: false };
  const host = createOrmHost({
    driver: {
      kind: 'typeorm', dialect: 'sqlite', connection: db,
      async transaction(fn) {
        db.exec('BEGIN IMMEDIATE');
        try {
          const result = await fn(db);
          db.exec('COMMIT');
          return result;
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      },
    },
    outbox: {
      async enqueue(manager, data) {
        manager.prepare('INSERT INTO outbox VALUES (?, ?, ?, ?)')
          .run(data.scope.tenantId, data.scope.organizationId, data.eventId, JSON.stringify(data.payload));
        if (control.fail) throw new Error('Failure after appending the outbox row');
      },
    },
  });
  const stock = host.bind('organization', manager => ({
    fields: ['id'],
    async insert(row) {
      manager.prepare('INSERT INTO stock VALUES (?, ?, ?)').run(row.tenantId, row.organizationId, row.id);
      return row;
    },
  }));
  const counts = () => [
    db.prepare('SELECT count(*) AS n FROM stock').get().n,
    db.prepare('SELECT count(*) AS n FROM outbox').get().n,
  ];
  return { db, stock, host, counts, control };
}

test('interruption after both real inserts rolls back, even if the caller catches the outbox error', async () => {
  const { db, host, counts, control, stock } = setup();
  try {
    control.fail = true;
    await expect(host.transaction(context, async unit => {
      await unit.repository(stock).insert({ id: 'i' });
      await expect(unit.enqueue(event)).rejects.toThrow(/after appending/);
      expect(counts()).toEqual([1, 1]);
    })).rejects.toThrow(/after appending/);
    expect(counts()).toEqual([0, 0]);

    control.fail = false;
    await host.transaction(context, async unit => {
      await unit.repository(stock).insert({ id: 'i' });
      await host.transaction(context, child => child.enqueue(event), unit);
    });
    expect(counts()).toEqual([1, 1]);
    expect(db.prepare('SELECT * FROM outbox').get()).toEqual({
      tenant: 't', org: 'o', id: 'e', payload: '{"id":"i"}',
    });

    await expect(host.transaction(context, async unit => {
      await unit.repository(stock).insert({ id: 'second' });
      await unit.enqueue(event);
    })).rejects.toThrow(/UNIQUE/);
    expect(counts()).toEqual([1, 1]);
  } finally { db.close(); }
});

test('a deferred outbox constraint rejects the result and releases the connection for retry', async () => {
  const { db, host, counts, stock } = setup();
  try {
    db.exec(`PRAGMA foreign_keys = ON;
      CREATE TABLE publication (
        tenant TEXT, org TEXT, item TEXT,
        FOREIGN KEY (tenant, org, item) REFERENCES stock (tenant, org, id)
          DEFERRABLE INITIALLY DEFERRED
      );
      CREATE TRIGGER publish AFTER INSERT ON outbox BEGIN
        INSERT INTO publication VALUES (NEW.tenant, NEW.org, json_extract(NEW.payload, '$.id'));
      END;`);
    const observed = [];
    const failed = host.transaction(context, async unit => {
      await unit.repository(stock).insert({ id: 'i' });
      await unit.enqueue({ ...event, payload: { id: 'missing' } });
      observed.push(counts());
      return 'uncommitted';
    });
    // Queue on the same connection before the first transaction finishes.
    const retry = host.transaction(context, async unit => {
      observed.push(counts());
      await unit.enqueue(event);
      await unit.repository(stock).insert({ id: 'i' });
      return 'committed';
    });
    await Promise.all([
      expect(failed).rejects.toThrow(/FOREIGN KEY/),
      expect(retry).resolves.toBe('committed'),
    ]);
    expect(observed).toEqual([[1, 1], [0, 0]]);
    expect(counts()).toEqual([1, 1]);
    expect(db.prepare('SELECT * FROM publication').all()).toEqual([{ tenant: 't', org: 'o', item: 'i' }]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally { db.close(); }
});

test('serializes competing writes on one handle without losing scope or outbox rows', async () => {
  const { db, host, counts, stock } = setup();
  try {
    await Promise.all(Array.from({ length: 20 }, (_, i) => {
      const tenantId = 't-' + i;
      return host.transaction({ ...context, tenantId }, async unit => {
        await unit.repository(stock).insert({ id: 'i' });
        await Promise.resolve();
        await unit.enqueue({ ...event, scope: { ...event.scope, tenantId } });
      });
    }));
    expect(counts()).toEqual([20, 20]);
    expect(db.prepare('SELECT count(*) AS n FROM stock JOIN outbox USING (tenant, org)').get().n).toBe(20);
  } finally { db.close(); }
});
