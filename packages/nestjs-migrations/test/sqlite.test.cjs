// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');
const { runMigrations } = require('../dist/index.cjs');

test('rolls back interrupted DDL and resumes only the missing suffix', async () => {
  const db = new DatabaseSync(':memory:');
  const sql = new Map([
    ['CreateCatalog1740811220961', 'CREATE TABLE catalog (id TEXT PRIMARY KEY, name TEXT)'],
    ['AddIndex1740811220962', 'CREATE INDEX idx_catalog_name ON catalog(name)'],
  ]);
  const digest = source => createHash('sha256').update(source).digest('hex');
  const records = [...sql].map(([id, source]) => ({
    id, owner: 'catalog', timestamp: Number(id.slice(-13)), checksum: digest(source),
    tables: ['catalog'], budget: 1000,
  }));
  try {
    db.exec('CREATE TABLE migrations (seq INTEGER PRIMARY KEY, id TEXT UNIQUE, owner TEXT, timestamp INTEGER, checksum TEXT, tables TEXT, budget INTEGER)');
    const applied = async () => db.prepare('SELECT id, owner, timestamp, checksum, tables, budget FROM migrations ORDER BY seq')
      .all().map(row => ({ ...row, tables: JSON.parse(row.tables) }));
    const hasIndex = () => !!db.prepare("SELECT name FROM sqlite_schema WHERE name='idx_catalog_name'").get();
    const writes = [];
    let interrupt = true;
    const session = {
      applied,
      async applyAndRecord(record) {
        const source = sql.get(record.id);
        if (!source || digest(source) !== record.checksum) throw new Error('Unverified implementation');
        db.exec('BEGIN IMMEDIATE');
        try {
          writes.push(record.id);
          db.exec(source);
          if (record.id === records[1].id && interrupt) {
            expect(hasIndex()).toBe(true);
            throw new Error('Interrupted after DDL');
          }
          db.prepare('INSERT INTO migrations (id, owner, timestamp, checksum, tables, budget) VALUES (?, ?, ?, ?, ?, ?)')
            .run(record.id, record.owner, record.timestamp, record.checksum,
              JSON.stringify(record.tables), record.budget);
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      },
    };
    // This fixture owns the only connection. The lock contract is tested separately.
    const host = { withLock: fn => fn(session) };
    await expect(runMigrations(records, host)).rejects.toThrow('Interrupted after DDL');
    expect(await applied()).toEqual([records[0]]);
    expect(hasIndex()).toBe(false);
    interrupt = false;
    await expect(runMigrations(records, host)).resolves.toEqual([records[1]]);
    expect(hasIndex()).toBe(true);
    await expect(runMigrations(records, host)).resolves.toEqual([]);
    expect(await applied()).toEqual(records);
    db.prepare('UPDATE migrations SET checksum = ? WHERE seq = 1').run('0'.repeat(64));
    await expect(runMigrations(records, host)).rejects.toThrow(/history mismatch/);
    expect(writes).toEqual([records[0].id, records[1].id, records[1].id]);
  } finally { db.close(); }
});
