// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { createHash } = require('node:crypto');
const { mkdtempDisposableSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { runMigrations } = require('../dist/index.cjs');

const sql = new Map([
  ['CreateCatalog', 'CREATE TABLE catalog (id INTEGER PRIMARY KEY)'],
  ['AddName', 'ALTER TABLE catalog ADD COLUMN name TEXT'],
  ['IndexName', 'CREATE INDEX idx_catalog_name ON catalog(name)'],
]);
const digest = source => createHash('sha256').update(source).digest('hex');
const plan = [...sql].map(([id, source], index) => ({
  id, owner: 'catalog', timestamp: 1740811220961 + index, checksum: digest(source),
  tables: ['catalog'], budget: 1000,
}));

test.each([
  ['before commit', 1, ['CreateCatalog', 'AddName', 'AddName', 'IndexName']],
  ['after commit', 2, ['CreateCatalog', 'AddName', 'IndexName']],
])('reopens the ledger after interruption %s', async (failure, committed, attempts) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'migration-restart-'));
  const path = join(temp.path, 'catalog.sqlite');
  const writes = [];
  let interrupt = true;

  // One starter at a time. Every invocation gets a new connection to the same file.
  const host = {
    async withLock(fn) {
      const db = new DatabaseSync(path);
      try {
        db.exec('CREATE TABLE IF NOT EXISTS ledger (seq INTEGER PRIMARY KEY, entry TEXT NOT NULL)');
        return await fn({
          async applied() {
            return db.prepare('SELECT entry FROM ledger ORDER BY seq').all().map(row => JSON.parse(row.entry));
          },
          async applyAndRecord(record) {
            const source = sql.get(record.id);
            expect(digest(source)).toBe(record.checksum);
            writes.push(record.id);
            const stop = interrupt && record.id === 'AddName';
            db.exec('BEGIN IMMEDIATE');
            try {
              db.exec(source);
              db.prepare('INSERT INTO ledger (entry) VALUES (?)').run(JSON.stringify(record));
              if (stop && failure === 'before commit') throw new Error(failure);
              db.exec('COMMIT');
            } catch (error) {
              db.exec('ROLLBACK');
              throw error;
            }
            if (stop) throw new Error(failure);
          },
        });
      } finally { db.close(); }
    },
  };
  function inspect(count) {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const ledger = db.prepare('SELECT entry FROM ledger ORDER BY seq').all();
      expect(ledger.map(row => JSON.parse(row.entry))).toEqual(plan.slice(0, count));
      const columns = db.prepare('PRAGMA table_info(catalog)').all().map(row => row.name);
      expect(columns).toEqual(count >= 2 ? ['id', 'name'] : ['id']);
      const indexes = db.prepare('PRAGMA index_list(catalog)').all().map(row => row.name);
      expect(indexes).toEqual(count === 3 ? ['idx_catalog_name'] : []);
    } finally { db.close(); }
  }

  try {
    await expect(runMigrations(plan, host)).rejects.toThrow(failure);
    expect(writes).toEqual(['CreateCatalog', 'AddName']);
    inspect(committed);
    interrupt = false;
    await expect(runMigrations(plan, host)).resolves.toEqual(plan.slice(committed));
    await expect(runMigrations(plan, host)).resolves.toEqual([]);
    inspect(plan.length);
    expect(writes).toEqual(attempts);
  } finally { temp.remove(); }
});
