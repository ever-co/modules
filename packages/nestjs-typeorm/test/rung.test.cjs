// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { DataSource, EntitySchema } = require('typeorm');
const { createOrmHost } = require('@ever-co/nestjs-orm');
const { GLOBAL_WRITE_PERMISSION, REASSIGN_PERMISSION, SCOPE_ABSENT } = require('@ever-co/nestjs-tenancy');
const { bindTypeOrmRepository } = require('../dist/index.cjs');

const context = (tenantId, kind, permissions = []) => ({
  tenantId, organizationId: undefined, actor: { id: kind, kind }, permissions, locale: 'en',
  correlationId: kind + tenantId,
});
const user = context('a', 'user');
const other = context('b', 'user');
const installer = context('a', 'service', [GLOBAL_WRITE_PERMISSION, REASSIGN_PERMISSION]);

// A rung table: the scope columns are nullable, the primary key is the local ID alone.
const rung = new EntitySchema({
  name: 'Install', tableName: 'install',
  columns: {
    tenantId: { type: String, nullable: true },
    organizationId: { type: String, nullable: true },
    code: { type: String, primary: true },
    qty: { type: Number },
  },
});
// A table that keeps today's shape: the scope column is part of the composite key.
const shared = new EntitySchema({
  name: 'Shared', tableName: 'shared',
  columns: { tenantId: { type: String, primary: true }, code: { type: String, primary: true }, qty: { type: Number } },
});
// The same table declared strict: a rung binding cannot be issued against it.
const strict = new EntitySchema({
  name: 'Strict', tableName: 'strict',
  columns: {
    tenantId: { type: String, nullable: false },
    organizationId: { type: String, nullable: false },
    code: { type: String, primary: true },
    qty: { type: Number },
  },
});
const rungSpec = {
  level: 'tenant', rungs: ['global', 'tenant'],
  columns: { tenant: 'tenantId', organization: 'organizationId' },
};

let db, host, globalBinding, tenantBinding, strictBinding, sharedBinding;
const run = (ctx, work, token) => host.transaction(ctx, unit => work(unit.repository(token)));
const find = (ctx, token, branches = [{}]) => run(ctx, repo => repo.find(branches), token)
  .then(rows => rows.map(({ code, qty, tenantId }) => ({ code, qty, tenantId })).sort((x, y) => x.code < y.code ? -1 : 1));

beforeEach(async () => {
  db = await new DataSource({ type: 'sqljs', entities: [rung, shared, strict], synchronize: false, migrationsRun: false })
    .initialize();
  await db.query('CREATE TABLE install (tenantId TEXT, organizationId TEXT, code TEXT NOT NULL, qty INTEGER NOT NULL, ' +
    'PRIMARY KEY (code))');
  await db.query('CREATE TABLE shared (tenantId TEXT NOT NULL, code TEXT NOT NULL, qty INTEGER NOT NULL, ' +
    'PRIMARY KEY (tenantId, code))');
  await db.query('CREATE TABLE strict (tenantId TEXT NOT NULL, organizationId TEXT NOT NULL, code TEXT NOT NULL, ' +
    'qty INTEGER NOT NULL, PRIMARY KEY (code))');
  host = createOrmHost({
    driver: { kind: 'typeorm', dialect: 'sqlite', connection: db, transaction: job => db.transaction(job) },
    outbox: { enqueue: async () => { throw new Error('unexpected delivery'); } },
  });
  globalBinding = bindTypeOrmRepository(host, 'global', { entity: rung, fields: ['code', 'qty'], spec: rungSpec });
  tenantBinding = bindTypeOrmRepository(host, 'tenant', { entity: rung, fields: ['code', 'qty'], spec: rungSpec });
  strictBinding = bindTypeOrmRepository(host, 'global', { entity: strict, fields: ['code', 'qty'], spec: rungSpec });
  sharedBinding = bindTypeOrmRepository(host, 'tenant', { entity: shared, fields: ['code', 'qty'] });
});
afterEach(async () => { if (db?.isInitialized) await db.destroy(); });

const installRow = (code, qty) => run(installer, repo => repo.insert({ code, qty }), globalBinding);

test('the global rung states the scope columns absent and reads only its own rows', async () => {
  expect(await installRow('inst-1', 1)).toMatchObject({ code: 'inst-1', qty: 1, tenantId: null, organizationId: null });
  await run(user, repo => repo.insert({ code: 'own-1', qty: 2 }), tenantBinding);
  expect(await db.query('SELECT code, tenantId, organizationId FROM install ORDER BY code'))
    .toEqual([{ code: 'inst-1', tenantId: null, organizationId: null }, { code: 'own-1', tenantId: 'a', organizationId: null }]);
  expect(await find(user, globalBinding)).toEqual([{ code: 'inst-1', qty: 1, tenantId: null }]);
  expect(await find(user, tenantBinding)).toEqual([{ code: 'own-1', qty: 2, tenantId: 'a' }]);
  expect(await find(other, tenantBinding)).toEqual([]);
});

test('writing the global rung needs the permission the kit names', async () => {
  await expect(run(user, repo => repo.insert({ code: 'inst-1', qty: 1 }), globalBinding)).rejects.toThrow(/installation row/);
  expect(await db.query('SELECT COUNT(*) AS n FROM install')).toEqual([{ n: 0 }]);
  expect(await installRow('inst-1', 1)).toMatchObject({ tenantId: null });
});

test('the marker only ever travels on the declared scope columns', async () => {
  await installRow('inst-1', 1);
  // A caller cannot state an absence at all, so it cannot aim one at an ordinary column: the kit refuses the
  // marker above the driver, and the driver's own gate (where()) refuses it on a column it did not declare.
  await expect(run(user, repo => repo.find([{ qty: SCOPE_ABSENT }]), globalBinding))
    .rejects.toThrow(/Unsupported field value/);
  // On a write the kit's permission gate for the global rung runs first, so this caller never reaches the
  // marker check at all: the refusal is the permission, and nothing is written.
  await expect(run(user, repo => repo.update([{ qty: SCOPE_ABSENT }], { qty: 7 }), globalBinding))
    .rejects.toThrow(/Writing an installation row requires a service or system actor with scope:global:write/);
  // The read the binding does state travels as the marker and comes back as `IS NULL` on both scope columns.
  expect(await run(user, repo => repo.find([{ code: 'inst-1' }]), globalBinding))
    .toMatchObject([{ code: 'inst-1', tenantId: null, organizationId: null }]);
  expect(await db.query('SELECT COUNT(*) AS n FROM install')).toEqual([{ n: 1 }]);
});

test('a rung binding refuses a table whose scope column is not nullable', async () => {
  await expect(run(user, repo => repo.find([{}]), strictBinding)).rejects.toThrow(/entire scoped composite key/);
});

test('reassign moves a row up the ladder, and the row leaves the rung it was on', async () => {
  await installRow('inst-2', 5);
  expect(await run(installer, repo => repo.reassign([{ code: 'inst-2' }], 'tenant', REASSIGN_PERMISSION), globalBinding))
    .toBe(1);
  expect(await db.query('SELECT tenantId FROM install WHERE code = \'inst-2\'')).toEqual([{ tenantId: 'a' }]);
  expect(await find(installer, globalBinding)).toEqual([]);
  expect(await find(installer, tenantBinding)).toEqual([{ code: 'inst-2', qty: 5, tenantId: 'a' }]);
  await expect(run(installer, repo => repo.reassign([{ code: 'inst-2' }], 'global', REASSIGN_PERMISSION), globalBinding))
    .rejects.toThrow(/up a declared rung/);
});

test('a mapping that names no spec keeps the composite-key behaviour of today', async () => {
  await run(user, repo => repo.insert({ code: 'x', qty: 1 }), sharedBinding);
  await run(other, repo => repo.insert({ code: 'x', qty: 2 }), sharedBinding);
  expect(await run(user, repo => repo.find([{}]), sharedBinding))
    .toEqual([{ tenantId: 'a', code: 'x', qty: 1 }]);
});
