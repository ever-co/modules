// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { DataSource, EntitySchema } = require('typeorm');
const { createOrmHost } = require('@ever-co/nestjs-orm');
const { bindTypeOrmRepository } = require('../dist/index.cjs');

const context = (tenantId, organizationId) => ({
  tenantId, organizationId, actor: { id: 'alice', kind: 'user' },
  permissions: [], locale: 'en', correlationId: tenantId + organizationId,
});
const a = context('a', 'east');
const b = context('b', 'east');
const c = context('a', 'west');
const pk = { type: String, primary: true };
const entity = new EntitySchema({
  name: 'Stock', tableName: 'stock',
  columns: {
    tenantId: { ...pk, name: 'tenant_id' }, organizationId: { ...pk, name: 'org_id' },
    code: { ...pk, name: 'stock_code' }, qty: { type: Number }, note: { type: String, nullable: true },
  },
});
const common = new EntitySchema({
  name: 'Shared', tableName: 'shared',
  columns: { tenantId: pk, code: pk, qty: { type: Number } },
});
const fields = ['code', 'qty', 'note'];
const mapping = { entity, fields };
const byCode = [{ code: 'x' }, { code: 'y' }];
const values = (code, qty) => ({ code, qty, note: null });
let db, host, binding;
const run = (ctx, work, token = binding) => host.transaction(ctx, unit => work(unit.repository(token)));
const seed = () => Promise.all([a, b, c].map(ctx => run(ctx, async repo => {
  for (const [i, code] of ['x', 'y', 'z'].entries()) {
    const row = await repo.insert(values(code, i));
    expect(row).toEqual({ ...values(code, i), tenantId: ctx.tenantId, organizationId: ctx.organizationId });
  }
})));
const rows = ctx => run(ctx, repo => repo.find([{}])).then(result =>
  result.map(({ code, qty }) => [code, qty]).sort());

beforeEach(async () => {
  // A real in-memory SQLite database. Production hosts select their own native driver.
  db = await new DataSource({
    type: 'sqljs', entities: [entity, common], synchronize: false, migrationsRun: false,
  }).initialize();
  await db.query('CREATE TABLE stock (tenant_id TEXT NOT NULL, org_id TEXT NOT NULL, stock_code TEXT NOT NULL, ' +
    'qty INTEGER NOT NULL, note TEXT, PRIMARY KEY (tenant_id, org_id, stock_code))');
  await db.query('CREATE TABLE shared (tenantId TEXT NOT NULL, code TEXT NOT NULL, qty INTEGER NOT NULL, ' +
    'PRIMARY KEY (tenantId, code))');
  host = createOrmHost({
    driver: { kind: 'typeorm', dialect: 'sqlite', connection: db, transaction: job => db.transaction(job) },
    outbox: { enqueue: async () => { throw new Error('unexpected delivery'); } },
  });
  binding = bindTypeOrmRepository(host, 'organization', mapping);
});

afterEach(async () => { if (db?.isInitialized) await db.destroy(); });

test('re-reads every inserted row by its entire scoped composite key', async () => {
  await seed();
  expect(await db.query('SELECT COUNT(*) AS n FROM stock')).toEqual([{ n: 9 }]);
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
  await db.query("INSERT INTO stock VALUES ('a', 'east', 'wide', 9007199254740993, NULL)");
  await expect(run(a, async repo => {
    await repo.insert(values('ok', 1));
    await repo.find([{}]);
  })).rejects.toThrow(/Invalid stored value for qty/);
  expect(await run(a, repo => repo.find([{ code: 'ok' }]))).toEqual([]);
});

test('rolls back an insert when its re-read contains an unsafe integer', async () => {
  await db.query("CREATE TRIGGER adjust_quantity AFTER INSERT ON stock WHEN new.stock_code = 'adjust' " +
    "BEGIN UPDATE stock SET qty = 9007199254740993 WHERE tenant_id = new.tenant_id " +
    "AND org_id = new.org_id AND stock_code = new.stock_code; END");
  await expect(run(a, repo => repo.insert(values('adjust', 1)))).rejects.toThrow(/Invalid stored value for qty/);
  expect(await rows(a)).toEqual([]);
});

test('issued mappings retain a snapshot of writable fields', async () => {
  const local = { entity, fields: ['code', 'qty'] };
  const token = bindTypeOrmRepository(host, 'organization', local);
  local.fields.push('note');
  local.entity = common;
  await expect(run(a, repo => repo.insert(values('x', 10)), token)).rejects.toThrow(/Unmapped/);
  expect(await run(a, repo => repo.insert({ code: 'x', qty: 10 }), token)).toMatchObject({ organizationId: 'east' });
});

test('tenant-wide records remain separate across tenants', async () => {
  const token = bindTypeOrmRepository(host, 'tenant', { entity: common, fields: ['code', 'qty'] });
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
  ['tenant', entity, ['code', 'qty'], /composite key|Organization column/],
  ['organization', common, ['code', 'qty'], /composite key/],
  ['organization', entity, ['qty'], /composite key/],
  ['organization', entity, [...fields, 'missing'], /writable scalar/],
])('checks metadata on first use for %s scope', async (level, target, mapped, message) => {
  const token = bindTypeOrmRepository(host, level, { entity: target, fields: mapped });
  await expect(run(a, repo => repo.find([{}]), token)).rejects.toThrow(message);
});

test('rejects unknown scopes, absent managers and the wrong driver', () => {
  expect(() => bindTypeOrmRepository(host, 'other', mapping)).toThrow(/Invalid scope/);
  expect(() => bindTypeOrmRepository({ kind: 'mikro-orm' }, 'organization', mapping)).toThrow(/TypeORM host/);
  expect(() => bindTypeOrmRepository({
    kind: 'typeorm', bind: (_level, factory) => factory(db.manager),
  }, 'organization', mapping)).toThrow(/Active transaction/);
});

test('rejects ambiguous case folding and noncanonical UUID identifiers', async () => {
  const tenant = db.getMetadata(entity).columns.find(column => column.propertyName === 'tenantId');
  tenant.collation = 'NOCASE';
  await expect(run(a, repo => repo.remove(byCode))).rejects.toThrow(/collation/);
  tenant.collation = undefined;
  tenant.type = 'uuid';
  const canonical = 'd9054d0e-0cab-4deb-a92a-32cd319cc674';
  await expect(run(context(canonical.toUpperCase(), 'east'), repo => repo.remove(byCode)))
    .rejects.toThrow(/Invalid value for tenantId/);
  expect(await run(context(canonical, 'east'), repo => repo.remove(byCode))).toBe(0);
});

test('rejects a generated, transformed or aliased key before calling a driver', async () => {
  const meta = db.getMetadata(entity);
  const local = meta.columns.find(column => column.propertyName === 'code');
  local.isGenerated = true;
  await expect(run(a, repo => repo.find([{}]))).rejects.toThrow(/writable scalar/);
  local.isGenerated = false;
  local.transformer = { to: value => value, from: value => value };
  await expect(run(a, repo => repo.find([{}]))).rejects.toThrow(/writable scalar/);
  local.transformer = undefined;
  local.databaseName = 'tenant_id';
  await expect(run(a, repo => repo.find([{}]))).rejects.toThrow(/Ambiguous/);
});

test('the absence of a tenant match never falls back to another organization', async () => {
  await run(c, repo => repo.insert(values('only', 1)));
  const target = [{ code: 'only' }];
  expect(await run(a, repo => repo.find(target))).toEqual([]);
  expect(await run(a, repo => repo.update(target, { qty: 100 }))).toBe(0);
  expect(await run(a, repo => repo.remove(target))).toBe(0);
  expect(await rows(c)).toEqual([['only', 1]]);
});
