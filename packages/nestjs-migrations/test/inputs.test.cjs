// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { verifyMigrationInputs, runVerifiedMigrations } = require('../dist/index.cjs');
const { records, inputs, invalidPaths, cases } = require('../../../spec/migrations/vectors/inputs.json');

function receipt(key) {
  const [id, entry, files] = inputs[key];
  return { id, entry, files: files.map(([path, hex]) => ({ path, checksum: hex.repeat(64) })) };
}

test.each(cases)('%s', (_, release, reviewed, staged, ok) => {
  const check = () => verifyMigrationInputs(release.map(key => records[key]), reviewed.map(receipt), staged.map(receipt));
  if (ok) expect(check()).toBeUndefined();
  else expect(check).toThrow(/migration/i);
});

test.each([...invalidPaths, '\ud800'])('invalid relative input name %#', path => {
  const item = receipt('seed');
  item.files[1].path = path;
  expect(() => verifyMigrationInputs([records.seed], [item], [item])).toThrow(/Invalid input file/);
});

test('rejects invalid input shapes and malformed digests even when both sets agree', () => {
  const seed = receipt('seed');
  for (const list of [null, {}, [null], [{ ...seed, entry: 42 }], [{ ...seed, files: null }],
    [{ ...seed, files: [...seed.files, null] }], [{ ...seed, files: [...seed.files, { path: 'a', checksum: 'a' }] }]]) {
    expect(() => verifyMigrationInputs([records.seed], list, list)).toThrow();
  }
});

test.each(cases)('verified run: %s', async (_, release, reviewed, staged, ok) => {
  const plan = release.map(key => records[key]);
  const journal = [];
  let locks = 0;
  const result = runVerifiedMigrations(plan, reviewed.map(receipt), staged.map(receipt), {
    withLock(work) {
      locks++;
      return work({
        async applied() { return journal; },
        async applyAndRecord(row) { journal.push(row); },
      });
    },
  });
  if (ok) {
    await expect(result).resolves.toEqual(plan);
    expect(journal).toEqual(plan);
    expect(locks).toBe(1);
  } else {
    await expect(result).rejects.toThrow(/migration/i);
    expect(locks).toBe(0);
    expect(journal).toEqual([]);
  }
});

test('the lock receives the same descriptor snapshot checked against the inputs', async () => {
  const plan = structuredClone([records.next, records.seed]);
  const staged = receipt('next');
  const files = staged.files;
  const journal = [records.seed];
  const pending = await runVerifiedMigrations(plan, [receipt('seed'), receipt('next')], [
    receipt('reversed'),
    { ...staged, get files() {
      plan[0].budget++;
      return files;
    } },
  ], {
    withLock(work) {
      plan[0].tables.push('unreviewed');
      plan.length = 0;
      return work({
        async applied() { return journal; },
        async applyAndRecord(row) {
          expect(Object.isFrozen(row)).toBe(true);
          expect(Object.isFrozen(row.tables)).toBe(true);
          journal.push(row);
        },
      });
    },
  });
  expect(pending).toEqual([records.next]);
  expect(journal).toEqual([records.seed, records.next]);
  expect(Object.isFrozen(pending)).toBe(true);
});

test('a successful preflight still requires exactly one new journal entry per commit', async () => {
  let writes = 0;
  const host = {
    withLock: work => work({
      async applied() { return []; },
      async applyAndRecord() { writes++; },
    }),
  };
  await expect(runVerifiedMigrations(
    [records.seed, records.next], [receipt('seed'), receipt('next')], [receipt('next'), receipt('seed')], host,
  )).rejects.toThrow('Expected exactly one committed migration after Seed');
  expect(writes).toBe(1);
});

test('checks a changed seed dependency before resuming the pending suffix', async () => {
  const db = new DatabaseSync(':memory:');
  const hash = value => createHash('sha256').update(value).digest('hex');
  const schema = 'CREATE TABLE entries (id INTEGER PRIMARY KEY)';
  const seed = 'INSERT INTO entries SELECT value FROM json_each(?)';
  const plan = [schema, seed].map((sql, index) => ({
    ...records.seed, id: 'apply' + index, timestamp: index + 1, checksum: hash(sql),
  }));
  function stage(count) {
    const data = JSON.stringify(Array.from({ length: count }, (_, n) => n + 1));
    const groups = [{ 'create.sql': schema }, { 'seed.sql': seed, 'data.json': data }];
    const list = groups.map((group, i) => ({
      id: plan[i].id, entry: i ? 'seed.sql' : 'create.sql',
      files: Object.entries(group).map(([path, bytes]) => ({ path, checksum: hash(bytes) })),
    }));
    return { list, groups };
  }
  const reviewed = stage(47).list;
  let interrupt = true;
  let locks = 0;
  async function release(bundle) {
    return runVerifiedMigrations(plan, reviewed, bundle.list, {
      withLock(work) {
        locks++;
        return work({
          async applied() {
            return db.prepare('SELECT item FROM journal ORDER BY seq').all().map(row => JSON.parse(row.item));
          },
          async applyAndRecord(record) {
            db.exec('BEGIN IMMEDIATE');
            try {
              if (record.id === 'apply0') db.exec(bundle.groups[0]['create.sql']);
              else {
                const group = bundle.groups[1];
                db.prepare(group['seed.sql']).run(group['data.json']);
                if (interrupt) throw new Error('Interrupted seed');
              }
              db.prepare('INSERT INTO journal (item) VALUES (?)').run(JSON.stringify(record));
              db.exec('COMMIT');
            } catch (error) {
              db.exec('ROLLBACK');
              throw error;
            }
          },
        });
      },
    });
  }
  try {
    db.exec('CREATE TABLE journal (seq INTEGER PRIMARY KEY, item TEXT NOT NULL)');
    await expect(release(stage(47))).rejects.toThrow('Interrupted seed');
    interrupt = false;
    const drift = stage(47);
    drift.list[0].files.push({ path: 'unexpected.sql', checksum: hash('SELECT 1') });
    await expect(release(drift)).rejects.toThrow(/apply0/);
    await expect(release(stage(48))).rejects.toThrow(/apply1/);
    expect(locks).toBe(1);
    expect(db.prepare('SELECT count(*) AS n FROM entries').get().n).toBe(0);
    expect(db.prepare('SELECT count(*) AS n FROM journal').get().n).toBe(1);
    await expect(release(stage(47))).resolves.toEqual(plan.slice(1));
    await expect(release(stage(47))).resolves.toEqual([]);
    await expect(release(stage(48))).rejects.toThrow(/apply1/);
    expect(locks).toBe(3);
    expect(db.prepare('SELECT count(*) AS n FROM entries').get().n).toBe(47);
    expect(db.prepare('SELECT count(*) AS n FROM journal').get().n).toBe(2);
  } finally {
    db.close();
  }
});
