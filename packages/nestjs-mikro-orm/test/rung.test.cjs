// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { createOrmHost, mikroOrmDriver } = require('@ever-co/nestjs-orm');
const { GLOBAL_WRITE_PERMISSION, REASSIGN_PERMISSION, SCOPE_ABSENT } = require('@ever-co/nestjs-tenancy');
const { bindMikroOrmRepository } = require('../dist/index.cjs');

const context = (tenantId, kind, permissions = []) => ({
  tenantId, organizationId: undefined, actor: { id: kind, kind }, permissions, locale: 'en',
  correlationId: kind + tenantId,
});
const user = context('a', 'user');
const other = context('b', 'user');
const installer = context('a', 'service', [GLOBAL_WRITE_PERMISSION, REASSIGN_PERMISSION]);

const rungSpec = {
  level: 'tenant', rungs: ['global', 'tenant'],
  columns: { tenant: 'tenantId', organization: 'organizationId' },
};

let db, host, globalBinding, tenantBinding, strictBinding;
const run = (ctx, work, token) => host.transaction(ctx, unit => work(unit.repository(token)));
const find = (ctx, token, branches = [{}]) => run(ctx, repo => repo.find(branches), token)
  .then(rows => rows.map(({ code, qty, tenantId }) => ({ code, qty, tenantId })).sort((x, y) => x.code < y.code ? -1 : 1));
const query = sql => db.em.getConnection().execute(sql);

beforeAll(async () => {
  const { EntitySchema, MikroORM } = await import('@mikro-orm/core');
  const { SqliteDriver } = await import('@mikro-orm/sqlite');
  // A rung table: the scope columns are nullable, the primary key is the local ID alone.
  const rung = new EntitySchema({
    name: 'Install', tableName: 'install',
    properties: {
      tenantId: { type: 'string', nullable: true, fieldName: 'tenant_id' },
      organizationId: { type: 'string', nullable: true, fieldName: 'org_id' },
      code: { type: 'string', primary: true, fieldName: 'stock_code' },
      qty: { type: 'integer' },
    },
  });
  // The same shape declared NOT NULL: `scalar()` would refuse the null the rung states.
  const strict = new EntitySchema({
    name: 'Strict', tableName: 'strict',
    properties: {
      tenantId: { type: 'string', nullable: false, fieldName: 'tenant_id' },
      organizationId: { type: 'string', nullable: false, fieldName: 'org_id' },
      code: { type: 'string', primary: true, fieldName: 'stock_code' },
      qty: { type: 'integer' },
    },
  });
  db = await MikroORM.init({
    driver: SqliteDriver, entities: [rung, strict], dbName: ':memory:',
  });
  await query('CREATE TABLE install (tenant_id TEXT, org_id TEXT, stock_code TEXT NOT NULL, qty INTEGER NOT NULL, ' +
    'PRIMARY KEY (stock_code))');
  await query('CREATE TABLE strict (tenant_id TEXT NOT NULL, org_id TEXT NOT NULL, stock_code TEXT NOT NULL, ' +
    'qty INTEGER NOT NULL, PRIMARY KEY (stock_code))');
  host = createOrmHost({
    driver: mikroOrmDriver(db, 'sqlite'),
    outbox: { enqueue: async () => { throw new Error('unexpected delivery'); } },
  });
  globalBinding = bindMikroOrmRepository(host, 'global', { entity: rung, fields: ['code', 'qty'], spec: rungSpec });
  tenantBinding = bindMikroOrmRepository(host, 'tenant', { entity: rung, fields: ['code', 'qty'], spec: rungSpec });
  strictBinding = bindMikroOrmRepository(host, 'global', { entity: strict, fields: ['code', 'qty'], spec: rungSpec });
}, 30000);

afterEach(async () => {
  if (db) await query('DELETE FROM install');
});
afterAll(async () => { if (db) await db.close(true); });

const installRow = (code, qty) => run(installer, repo => repo.insert({ code, qty }), globalBinding);

test('the global rung reads only the rows whose scope columns are null', async () => {
  expect(await installRow('inst-1', 1)).toMatchObject({ code: 'inst-1', qty: 1, tenantId: null, organizationId: null });
  await run(user, repo => repo.insert({ code: 'own-1', qty: 2 }), tenantBinding);
  expect(await query('SELECT stock_code AS code, tenant_id AS tenantId FROM install ORDER BY stock_code'))
    .toEqual([{ code: 'inst-1', tenantId: null }, { code: 'own-1', tenantId: 'a' }]);
  expect(await find(user, globalBinding)).toEqual([{ code: 'inst-1', qty: 1, tenantId: null }]);
  expect(await find(user, tenantBinding)).toEqual([{ code: 'own-1', qty: 2, tenantId: 'a' }]);
  expect(await find(other, tenantBinding)).toEqual([]);
});

test('writing the global rung needs the permission the kit names', async () => {
  await expect(run(user, repo => repo.insert({ code: 'inst-1', qty: 1 }), globalBinding)).rejects.toThrow(/installation row/);
  expect(await query('SELECT COUNT(*) AS n FROM install')).toEqual([{ n: 0 }]);
  expect(await installRow('inst-1', 1)).toMatchObject({ tenantId: null });
});

test('the marker only ever travels on the declared scope columns', async () => {
  await installRow('inst-1', 1);
  await expect(run(user, repo => repo.find([{ qty: SCOPE_ABSENT }]), globalBinding))
    .rejects.toThrow(/Unsupported field value/);
  expect(await run(user, repo => repo.find([{ code: 'inst-1' }]), globalBinding))
    .toMatchObject([{ code: 'inst-1', tenantId: null, organizationId: null }]);
});

test('a rung binding refuses a table whose scope column is not nullable', async () => {
  await expect(run(user, repo => repo.find([{}]), strictBinding)).rejects.toThrow(/entire scoped composite key/);
});

test('reassign moves a row up the ladder, and the row leaves the rung it was on', async () => {
  await installRow('inst-2', 5);
  expect(await run(installer, repo => repo.reassign([{ code: 'inst-2' }], 'tenant', REASSIGN_PERMISSION), globalBinding))
    .toBe(1);
  expect(await query('SELECT tenant_id AS tenantId FROM install WHERE stock_code = \'inst-2\'')).toEqual([{ tenantId: 'a' }]);
  expect(await find(installer, globalBinding)).toEqual([]);
  expect(await find(installer, tenantBinding)).toEqual([{ code: 'inst-2', qty: 5, tenantId: 'a' }]);
  // Gap (4): the typeorm suite refuses a move downward (packages/nestjs-typeorm/test/rung.test.cjs:117-118) and
  // this suite never did, so nothing proved the MikroORM binding stops at the rung it stands on either.
  await expect(run(installer, repo => repo.reassign([{ code: 'inst-2' }], 'global', REASSIGN_PERMISSION), globalBinding))
    .rejects.toThrow(/up a declared rung/);
  expect(await query('SELECT tenant_id AS tenantId FROM install WHERE stock_code = \'inst-2\''))
    .toEqual([{ tenantId: 'a' }]);
  expect(await find(installer, tenantBinding)).toEqual([{ code: 'inst-2', qty: 5, tenantId: 'a' }]);
});

// Gap (4), second half: on a write the absence the kit stamped on the branch has to reach the driver as
// `is null`. Dropped on the way, the same statement matches the tenant's row too, and no test here covered
// the write path at all (the read path is covered above).
test('a write states the declared absence and touches only the rows at the binding rung', async () => {
  await installRow('inst-1', 1);                                          // the installation row: the global rung
  await run(user, repo => repo.insert({ code: 'own-1', qty: 2 }), tenantBinding);   // somebody else's row
  // An ordinary caller cannot put the marker in a write at all: the rung gate answers first, nothing changes.
  await expect(run(user, repo => repo.update([{ qty: SCOPE_ABSENT }], { qty: 7 }), globalBinding))
    .rejects.toThrow(/Writing an installation row requires a service or system actor with scope:global:write/);
  expect(await query('SELECT stock_code AS code, qty FROM install ORDER BY stock_code'))
    .toEqual([{ code: 'inst-1', qty: 1 }, { code: 'own-1', qty: 2 }]);
  // The only row a global binding may write is one whose scope columns are null, so a branch that names a
  // value only the tenant's row carries must change nothing: it is the stated absence doing the filtering.
  expect(await run(installer, repo => repo.update([{ qty: 2 }], { qty: 9 }), globalBinding)).toBe(0);
  expect(await query('SELECT stock_code AS code, qty, tenant_id AS tenantId FROM install ORDER BY stock_code'))
    .toEqual([{ code: 'inst-1', qty: 1, tenantId: null }, { code: 'own-1', qty: 2, tenantId: 'a' }]);
  // And the marker does reach the driver: the installation row, and only it, is updated.
  expect(await run(installer, repo => repo.update([{ code: 'inst-1' }], { qty: 9 }), globalBinding)).toBe(1);
  expect(await query('SELECT stock_code AS code, qty, tenant_id AS tenantId FROM install ORDER BY stock_code'))
    .toEqual([{ code: 'inst-1', qty: 9, tenantId: null }, { code: 'own-1', qty: 2, tenantId: 'a' }]);
});
