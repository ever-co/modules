// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const {
  MIGRATION_HOST, migrationDialect, quoteIdentifierFor, planMigrations, runMigrations,
} = require('../dist/index.cjs');

// Each record declares the table it touches and the rows it may mutate, as every record must.
const first = Object.freeze({
  owner: 'catalog', id: '1740811220961-Catalog', timestamp: 1740811220961, checksum: 'a'.repeat(64),
  tables: ['catalog_item'], budget: 5000,
});
const second = Object.freeze({
  owner: 'orders', id: 'CreateOrders1740811220962', timestamp: 1740811220962, checksum: 'b'.repeat(64),
  tables: ['orders_head'], budget: 5000,
});

test.each([
  ['postgres', 'postgres'], ['postgresql', 'postgres'], ['mysql', 'mysql'], ['mariadb', 'mysql'],
  ['sqlite', 'sqlite'], ['better-sqlite3', 'sqlite'],
])('normalizes %s and escapes the delimiter', (driver, expected) => {
  expect(migrationDialect(driver)).toBe(expected);
  const name = 'ta"`ble';
  expect(quoteIdentifierFor(driver, name)).toBe(expected === 'mysql' ? '`ta"``ble`' : '"ta""`ble"');
});

test.each(['', undefined, 'unknown', 'SQLITE', 'constructor'])('rejects unsupported driver %p', driver => {
  expect(() => migrationDialect(driver)).toThrow();
  expect(() => quoteIdentifierFor(driver, 'table')).toThrow();
});
test.each(['', ' table', 'table ', 'schema.table', 'a\0b', 'a\nb', null, 2])('rejects name %p', name => {
  expect(() => quoteIdentifierFor('sqlite', name)).toThrow();
});

test('both loaders share one injection token', async () => {
  expect((await import('../dist/index.js')).MIGRATION_HOST).toBe(MIGRATION_HOST);
});

test('sorts a copy by timestamp then case-sensitive ASCII ID independent of locale', () => {
  const lower = { ...first, id: 'a' };
  const upper = { ...first, id: 'Z' };
  const records = [second, lower, upper, first];
  const pending = planMigrations(records, [first]);
  expect(pending).toEqual([upper, lower, second]);
  expect(records).toEqual([second, lower, upper, first]);
  expect(Object.isFrozen(pending)).toBe(true);
  expect(pending.every(Object.isFrozen)).toBe(true);
  lower.id = 'x';
  expect(pending[1].id).toBe('a');
  expect(planMigrations([], [])).toEqual([]);
});

test.each([
  { id: '' }, { id: ' bad' }, { id: 'x/y' }, { id: 8 }, { owner: 'org.one' }, { owner: '' },
  { owner: undefined }, { timestamp: NaN }, { timestamp: 0 }, { timestamp: -1 }, { timestamp: 1.5 },
  { timestamp: Number.MAX_SAFE_INTEGER + 1 }, { checksum: 'a'.repeat(63) },
  { checksum: 'f'.repeat(65) }, { checksum: 'B'.repeat(64) }, { checksum: 'g'.repeat(64) },
])('rejects malformed descriptor %p before entering lock', async change => {
  const withLock = jest.fn();
  await expect(runMigrations([first, { ...second, ...change }], { withLock })).rejects.toThrow();
  expect(withLock).not.toHaveBeenCalled();
});

// The claim is part of the descriptor: a ledger row that dropped or renamed what the plan declares
// is not the migration that ran, exactly as the Rust runner treats it.
test('refuses a ledger row whose claim or budget differs from the plan', () => {
  expect(() => planMigrations([first], [{ ...first, tables: ['catalog_item_archive'] }]))
    .toThrow(/history mismatch at position 1/);
  expect(() => planMigrations([first], [{ ...first, tables: [] }]))
    .toThrow(/claims no table/);
  expect(() => planMigrations([first, second], [first, { ...second, tables: ['orders_head', 'orders_line'] }]))
    .toThrow(/history mismatch at position 2/);
  expect(() => planMigrations([first], [{ ...first, budget: first.budget - 1 }]))
    .toThrow(/history mismatch at position 1/);
  expect(() => planMigrations([first], [{ ...first, budget: undefined }]))
    .toThrow(/declares no budget/);
  // The same claim written another way is the same migration: a ledger row may list it unsorted.
  expect(planMigrations([first, second], [{ ...first, tables: ['catalog_item'] }])).toEqual([second]);
});

test('rejects duplicate IDs across owners and sparse records', () => {
  expect(() => planMigrations([first, { ...second, id: first.id }], [])).toThrow(/Duplicate/);
  expect(() => planMigrations(Array(1), [])).toThrow();
  expect(() => planMigrations([first], Array(1))).toThrow();
});

test.each([
  [[second]], [[second, first]], [[first, first]], [[first, second, { ...second, id: 'unexpected' }]],
  [[{ ...first, checksum: second.checksum }]], [[{ ...first, owner: 'other' }]],
  [[{ ...first, timestamp: first.timestamp + 1 }]], [[{ ...first, id: 'legacy' }]],
  [[{ ...first, tables: ['catalog_item_archive'] }]], [[{ ...first, tables: ['catalog_item', 'audit'] }]],
  [[{ ...first, budget: first.budget + 1 }]],
])('refuses incompatible history before writing %p', async history => {
  const applyAndRecord = jest.fn();
  const host = { withLock: fn => fn({ applied: async () => history, applyAndRecord }) };
  await expect(runMigrations([second, first], host)).rejects.toThrow();
  expect(applyAndRecord).not.toHaveBeenCalled();
});

test.each([[[]], [[second]], [[first, second]]])('stops at a broken commit receipt %#', async receipt => {
  const applied = jest.fn().mockResolvedValueOnce([]).mockResolvedValue(receipt);
  const applyAndRecord = jest.fn();
  const host = { withLock: fn => fn({ applied, applyAndRecord }) };
  await expect(runMigrations([first, second], host)).rejects.toThrow();
  expect(applyAndRecord).toHaveBeenCalledTimes(1);
});

test('snapshots before waiting, serializes starters and holds the lock through verification', async () => {
  let tail = Promise.resolve();
  let active = false;
  const history = [];
  const host = {
    withLock(fn) {
      const job = tail.then(async () => {
        expect(active).toBe(false);
        active = true;
        try {
          return await fn({
            applied: async () => { expect(active).toBe(true); return history.slice(); },
            applyAndRecord: async r => {
              await Promise.resolve();
              expect(active).toBe(true);
              history.push(r);
            },
          });
        } finally { active = false; }
      });
      tail = job.catch(() => {});
      return job;
    },
  };
  const records = [{ ...second }, first];
  const jobs = Array.from({ length: 16 }, () => runMigrations(records, host));
  records[0].owner = 'mutated';
  records.length = 0;
  const results = await Promise.all(jobs);
  expect(results[0]).toEqual([first, second]);
  expect(results.slice(1).flat()).toEqual([]);
  expect(history).toEqual([first, second]);
  expect(active).toBe(false);
});
