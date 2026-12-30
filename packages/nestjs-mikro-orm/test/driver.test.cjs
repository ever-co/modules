// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { createOrmHost, mikroOrmDriver } = require('@ever-co/nestjs-orm');
const { bindMikroOrmRepository } = require('../dist/index.cjs');

const context = (tenantId, organizationId) => ({
  tenantId, organizationId, actor: { id: 'alice', kind: 'user' },
  permissions: [], locale: 'en', correlationId: tenantId + organizationId,
});
const a = context('a', 'east');
const b = context('b', 'east');
const c = context('a', 'west');
const fields = ['code', 'qty', 'note'];
const byCode = [{ code: 'x' }, { code: 'y' }];
const values = (code, qty) => ({ code, qty, note: null });
let db, host, binding, entity, common, mapping;
const run = (ctx, work, token = binding) => host.transaction(ctx, unit => work(unit.repository(token)));
const seed = () => Promise.all([a, b, c].map(ctx => run(ctx, async repo => {
  for (const [i, code] of ['x', 'y', 'z'].entries()) {
    const row = await repo.insert(values(code, i));
    expect(row).toMatchObject({ ...values(code, i), tenantId: ctx.tenantId, organizationId: ctx.organizationId });
  }
})));
const rows = ctx => run(ctx, repo => repo.find([{}])).then(result =>
  result.map(({ code, qty }) => [code, qty]).sort());

beforeAll(async () => {
  const { EntitySchema, MikroORM } = await import('@mikro-orm/core');
  const { SqliteDriver } = await import('@mikro-orm/sqlite');
  const pk = { type: 'string', primary: true };
  entity = new EntitySchema({
    name: 'Stock', tableName: 'stock',
    properties: {
      tenantId: { ...pk, fieldName: 'tenant_id' }, organizationId: { ...pk, fieldName: 'org_id' },
      code: { ...pk, fieldName: 'stock_code' }, qty: { type: 'integer' }, note: { type: 'string', nullable: true },
    },
  });
  common = new EntitySchema({
    name: 'Shared', tableName: 'shared',
    properties: {
      tenantId: { ...pk, fieldName: 'tenant_id' }, code: { ...pk }, qty: { type: 'integer' },
    },
  });
  mapping = { entity, fields };
  db = await MikroORM.init({ driver: SqliteDriver, entities: [entity, common], dbName: ':memory:' });
  await db.em.getConnection().execute('CREATE TABLE stock (tenant_id TEXT NOT NULL, org_id TEXT NOT NULL, ' +
    'stock_code TEXT NOT NULL, qty INTEGER NOT NULL, note TEXT, PRIMARY KEY (tenant_id, org_id, stock_code))');
  await db.em.getConnection().execute('CREATE TABLE shared (tenant_id TEXT NOT NULL, code TEXT NOT NULL, ' +
    'qty INTEGER NOT NULL, PRIMARY KEY (tenant_id, code))');
  host = createOrmHost({
    driver: mikroOrmDriver(db, 'sqlite'),
    outbox: { enqueue: async () => { throw new Error('unexpected delivery'); } },
  });
  binding = bindMikroOrmRepository(host, 'organization', mapping);
}, 30000);

afterEach(async () => {
  if (db) {
    await db.em.getConnection().execute('DELETE FROM stock');
    await db.em.getConnection().execute('DELETE FROM shared');
  }
});
afterAll(async () => { if (db) await db.close(true); });

test('re-reads every inserted row by its entire scoped composite key', async () => {
  await seed();
  expect(await db.em.getConnection().execute('SELECT COUNT(*) AS n FROM stock')).toEqual([{ n: 9 }]);
  await expect(run(b, repo => repo.insert(values('y', 44)))).rejects.toThrow(/unique/i);
  expect(await rows(b)).toEqual([['x', 0], ['y', 1], ['z', 2]]);
});

test('scopes every branch of find, update and remove to the same organization', async () => {
  await seed();
  expect(await run(a, repo => repo.find(byCode))).toHaveLength(2);
  expect(await run(a, repo => repo.update(byCode, { qty: 100 }))).toBe(2);
  expect(await rows(a)).toEqual([['x', 100], ['y', 100], ['z', 2]]);
  expect(await run(a, repo => repo.remove(byCode))).toBe(2);
  expect(await rows(a)).toEqual([['z', 2]]);
  for (const ctx of [b, c]) expect(await rows(ctx)).toEqual([['x', 0], ['y', 1], ['z', 2]]);
});

test('reads both safe integer limits and nullable fields', async () => {
  for (const qty of [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]) {
    const input = values(String(qty), qty);
    expect(await run(a, repo => repo.insert(input))).toMatchObject(input);
    expect(await run(a, repo => repo.find([{ code: input.code }]))).toMatchObject([input]);
  }
});

test('rejects a stored integer outside the safe range and rolls back earlier writes', async () => {
  await db.em.getConnection().execute("INSERT INTO stock VALUES ('a', 'east', 'wide', 9007199254740993, NULL)");
  await expect(run(a, async repo => {
    await repo.insert(values('ok', 1));
    await repo.find([{}]);
  })).rejects.toThrow(/Invalid stored value for qty/);
  expect(await run(a, repo => repo.find([{ code: 'ok' }]))).toEqual([]);
});

test('rolls back an insert when its re-read contains an unsafe integer', async () => {
  await db.em.getConnection().execute("CREATE TRIGGER IF NOT EXISTS adjust_quantity AFTER INSERT ON stock WHEN new.stock_code = 'adjust' " +
    "BEGIN UPDATE stock SET qty = 9007199254740993 WHERE tenant_id = new.tenant_id " +
    "AND org_id = new.org_id AND stock_code = new.stock_code; END");
  await expect(run(a, repo => repo.insert(values('adjust', 1)))).rejects.toThrow(/Invalid stored value for qty/);
  expect(await rows(a)).toEqual([]);
});

test('issued mappings retain a snapshot of writable fields', async () => {
  const local = { entity, fields: ['code', 'qty'] };
  const token = bindMikroOrmRepository(host, 'organization', local);
  local.fields.push('note');
  local.entity = common;
  await expect(run(a, repo => repo.insert(values('x', 10)), token)).rejects.toThrow(/Unmapped/);
  expect(await run(a, repo => repo.insert({ code: 'x', qty: 10 }), token)).toMatchObject({ organizationId: 'east' });
});

test('tenant-wide records remain separate across tenants', async () => {
  const token = bindMikroOrmRepository(host, 'tenant', { entity: common, fields: ['code', 'qty'] });
  await run(a, repo => repo.insert({ code: 'x', qty: 1 }), token);
  await run(b, repo => repo.insert({ code: 'x', qty: 2 }), token);
  expect(await run(c, repo => repo.find([{}]), token)).toEqual([{ tenantId: 'a', code: 'x', qty: 1 }]);
});

test.each([
  ['missing local id', repo => repo.insert({ qty: 7 }), /Missing key/],
  ['null id', repo => repo.insert(values(null, 7)), /Missing key/],
  ['key change', repo => repo.update(byCode, { code: 'new' }), /Immutable/],
  ['null quantity', repo => repo.update(byCode, { qty: null }), /Invalid value/],
  ['wrong filter type', repo => repo.remove([{ code: 0 }]), /Invalid value/],
  ['fractional integer', repo => repo.insert(values('x', 1.5)), /Invalid value/],
  ['scope change', repo => repo.update([{ code: 'x' }, { code: 'y', organizationId: 'west' }], { qty: 9 }), /Conflicting/],
])('rolls back earlier writes on %s', async (_label, fail, message) => {
  await expect(run(a, async repo => {
    await repo.insert(values('x', 1));
    await fail(repo);
  })).rejects.toThrow(message);
  expect(await rows(a)).toEqual([]);
});

test.each([
  ['tenant', () => entity, ['code', 'qty'], /composite key|Organization column/],
  ['organization', () => common, ['code', 'qty'], /composite key/],
  ['organization', () => entity, ['qty'], /composite key/],
  ['organization', () => entity, [...fields, 'missing'], /writable scalar/],
])('checks metadata on first use for %s scope', async (level, target, mapped, message) => {
  const token = bindMikroOrmRepository(host, level, { entity: target(), fields: mapped });
  await expect(run(a, repo => repo.find([{}]), token)).rejects.toThrow(message);
});

test('rejects wrong scopes, inactive transaction managers and mismatched hosts', () => {
  expect(() => bindMikroOrmRepository(host, 'other', mapping)).toThrow(/Invalid scope/);
  expect(() => bindMikroOrmRepository({ kind: 'typeorm' }, 'organization', mapping)).toThrow(/MikroORM host/);
  for (const manager of [{}, db.em.fork()]) {
    expect(() => bindMikroOrmRepository({
      kind: 'mikro-orm', bind: (_level, factory) => factory(manager),
    }, 'organization', mapping)).toThrow(/Active transaction|transaction manager/);
  }
});

test('native updates and deletes are visible to repeated reads in the same unit', async () => {
  await run(a, async repo => {
    await repo.insert(values('x', 1));
    expect((await repo.find(byCode))[0].qty).toBe(1);
    expect(await repo.update(byCode, { qty: 5 })).toBe(1);
    expect((await repo.find(byCode))[0].qty).toBe(5);
    expect(await repo.remove(byCode)).toBe(1);
    expect(await repo.find(byCode)).toEqual([]);
  });
});

test('rejects MySQL scope metadata without binary collation', async () => {
  const strict = createOrmHost({
    driver: mikroOrmDriver(db, 'mysql'),
    outbox: { enqueue: async () => {} },
  });
  const token = bindMikroOrmRepository(strict, 'organization', mapping);
  await expect(strict.transaction(a, unit => unit.repository(token).find([{}]))).rejects.toThrow(/collation/);
});
test('the absence of a tenant match never falls back to another organization', async () => {
  await run(c, repo => repo.insert(values('only', 1)));
  const target = [{ code: 'only' }];
  expect(await run(a, repo => repo.find(target))).toEqual([]);
  expect(await run(a, repo => repo.update(target, { qty: 100 }))).toBe(0);
  expect(await run(a, repo => repo.remove(target))).toBe(0);
  expect(await rows(c)).toEqual([['only', 1]]);
});

test.each([undefined, null, -1, 0.5])('rejects invalid write counts and rolls back prior changes (%p)', async count => {
  const driver = mikroOrmDriver(db, 'sqlite');
  const wrapped = createOrmHost({
    driver: {
      ...driver,
      transaction: job => driver.transaction(manager => {
        manager.nativeDelete = async () => count;
        return job(manager);
      }),
    },
    outbox: { enqueue: async () => {} },
  });
  const token = bindMikroOrmRepository(wrapped, 'organization', mapping);
  await expect(wrapped.transaction(a, async unit => {
    const repo = unit.repository(token);
    await repo.insert(values('x', 1));
    await repo.remove(byCode);
  })).rejects.toThrow(/affected count/);
  expect(await rows(a)).toEqual([]);
});
