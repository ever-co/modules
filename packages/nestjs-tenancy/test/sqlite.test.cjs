// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { DatabaseSync } = require('node:sqlite');
const { createScopedRepository } = require('../dist/index.cjs');

const ctx = (tenantId, organizationId) => ({
  tenantId, organizationId, actor: { id: 'alice', kind: 'user' },
  permissions: [], locale: 'en', correlationId: tenantId + organizationId,
});

// Validate the mapping independently, bind all data and run one statement per operation.
const columns = new Map(['id', 'name', 'qty', 'tenantId', 'organizationId'].map(k => [k, '"' + k + '"']));
function column(key) {
  if (!columns.has(key)) throw new Error('Unknown column');
  return columns.get(key);
}
function predicate(branches) {
  const values = [];
  const sql = branches.map(branch => '(' + Object.entries(branch).map(([key, value]) => {
    values.push(value);
    return column(key) + ' = ?';
  }).join(' AND ') + ')').join(' OR ');
  return { sql, values };
}
function sqlite(db) {
  return {
    fields: ['id', 'name', 'qty'],
    async find(branches) {
      const { sql, values } = predicate(branches);
      return db.prepare('SELECT * FROM item WHERE ' + sql + ' ORDER BY id').all(...values);
    },
    async insert(row) {
      const keys = Object.keys(row).map(column);
      const params = keys.map(() => '?');
      return db.prepare('INSERT INTO item (' + keys.join(',') + ') VALUES (' + params.join(',') + ') RETURNING *')
        .get(...Object.values(row));
    },
    async update(branches, data) {
      const { sql, values } = predicate(branches);
      const fields = Object.keys(data).map(key => column(key) + ' = ?').join(', ');
      return db.prepare('UPDATE item SET ' + fields + ' WHERE ' + sql).run(...Object.values(data), ...values).changes;
    },
    async remove(branches) {
      const { sql, values } = predicate(branches);
      return db.prepare('DELETE FROM item WHERE ' + sql).run(...values).changes;
    },
  };
}

test('shared scope cases return only the selected organization across both branches', async () => {
  const cases = require('../../../spec/repository-sea-orm/vectors/rows.json');
  expect(cases).toHaveLength(13);
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE item (
      tenantId TEXT NOT NULL, organizationId TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL,
      PRIMARY KEY (tenantId, organizationId, id)
    )`);
    const repo = createScopedRepository('organization', sqlite(db));
    for (const { scope, id, body } of cases) {
      await repo.insert(ctx(...scope), { id, name: body });
    }
    const affected = await repo.update(ctx('t0', 'west'), [{ id: 'missing' }, { id: 'same' }], { name: 'edited' });
    expect(affected).toBe(1);
    for (const { scope: [tenantId, organizationId], id, visible } of cases) {
      const rows = await repo.find(ctx(tenantId, organizationId), [{ name: 'never' }, { id }]);
      expect(rows).toEqual([{ tenantId, organizationId, id, name: visible }]);
    }
  } finally { db.close(); }
});

test('identical keys in other tenants and organizations survive mixed-branch writes', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE item (
      tenantId TEXT NOT NULL, organizationId TEXT NOT NULL, id TEXT NOT NULL, name TEXT, qty INTEGER,
      PRIMARY KEY (tenantId, organizationId, id)
    )`);
    const repo = createScopedRepository('organization', sqlite(db));
    const a = ctx('t1', 'west');
    const b = ctx('t1', 'east');
    const c = ctx('t2', 'west');
    const branches = [{ id: 'a' }, { name: 'same' }];
    for (const scope of [a, b, c]) {
      await repo.insert(scope, { id: 'a', name: 'first', qty: 1 });
      await repo.insert(scope, { id: 'b', name: 'same', qty: 2 });
    }
    await repo.insert(b, { id: 'foreign', name: 'private', qty: 3 });
    await expect(repo.find(a, [{ id: 'foreign' }])).resolves.toEqual([]);
    await expect(repo.update(a, [{ id: 'foreign' }], { qty: 0 })).resolves.toBe(0);
    await expect(repo.remove(a, [{ id: 'foreign' }])).resolves.toBe(0);
    await expect(repo.update(a, [{ id: 'a' }, { id: 'b', tenantId: 't2' }], { qty: 0 })).rejects.toThrow();
    await expect(repo.update(a, branches, { organizationId: 'east', qty: 0 })).rejects.toThrow();
    await expect(repo.insert(a, { tenantId: 't2', id: 'spoof' })).rejects.toThrow();
    const before = await Promise.all([a, b, c].map(s => repo.find(s, branches)));
    for (const rows of before) expect(rows.map(r => r.qty)).toEqual([1, 2]);
    await expect(repo.update(a, branches, { qty: 5 })).resolves.toBe(2);
    expect((await repo.find(a, branches)).map(r => r.qty)).toEqual([5, 5]);
    await expect(repo.remove(a, branches)).resolves.toBe(2);
    await expect(repo.find(a, [{}])).resolves.toEqual([]);
    await expect(repo.find(b, branches)).resolves.toEqual(before[1]);
    await expect(repo.find(c, branches)).resolves.toEqual(before[2]);
    expect((await repo.find(b, [{ id: 'foreign' }]))[0].qty).toBe(3);
    expect(db.prepare('SELECT count(*) AS n FROM item').get().n).toBe(5);
  } finally { db.close(); }
});
