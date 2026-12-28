// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { CatalogPriceReader, CatalogPriceModule } = require('../dist/index.cjs');

const scope = { tenantId: 'company', organizationId: 'west' };
const context = { ...scope, actor: { id: 'alice', kind: 'user' }, permissions: [], locale: 'en', correlationId: 'req' };
const first = { ...scope, variantId: 'small', retailPrice: '0', retailPriceCurrency: 'EUR',
  unitCost: '123456789012345.123400', unitCostCurrency: 'USD' };
const second = { ...scope, variantId: 'Small', retailPrice: '21.75', retailPriceCurrency: null,
  unitCost: null, unitCostCurrency: null };

function fixture(rows = [first]) {
  const access = { checkPermission: jest.fn(async () => true), checkFeature: jest.fn(async () => true) };
  const transaction = jest.fn(async (ctx, work, existing) => work(existing ?? { context: ctx }));
  const loadPrices = jest.fn(async () => rows);
  const reader = new CatalogPriceReader({ host: { transaction }, access, store: { loadPrices } });
  return { reader, access, loadPrices, transaction };
}

test('reads once in the existing unit and returns only projected values in first request order', async () => {
  const extra = { ...first, label: 'private' };
  const f = fixture([second, extra]);
  const unit = { context };
  const ids = ['small', 'absent', 'Small', 'small'];
  const pending = f.reader.read(context, ids, unit);
  ids[0] = 'changed';
  const prices = await pending;
  extra.retailPrice = '10';
  expect(prices).toEqual([first, second]);
  expect(Object.isFrozen(prices) && prices.every(Object.isFrozen)).toBe(true);
  expect(f.transaction).toHaveBeenCalledWith(expect.objectContaining(scope), expect.any(Function), unit);
  expect(f.loadPrices).toHaveBeenCalledTimes(1);
  expect(f.loadPrices).toHaveBeenCalledWith(unit, ['small', 'absent', 'Small']);
  expect(Object.isFrozen(f.loadPrices.mock.calls[0][1])).toBe(true);
});

test('does not cache misses, successes or failed reads across calls', async () => {
  const f = fixture();
  f.loadPrices.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('read failed'));
  await expect(f.reader.read(context, ['small'])).resolves.toEqual([]);
  await expect(f.reader.read(context, ['small'])).rejects.toThrow('read failed');
  await expect(f.reader.read(context, ['small'])).resolves.toEqual([first]);
  f.loadPrices.mockResolvedValueOnce([]);
  await expect(f.reader.read(context, ['small'])).resolves.toEqual([]);
  expect(f.loadPrices).toHaveBeenCalledTimes(4);
});

test('an authorized empty request performs no storage work', async () => {
  const f = fixture();
  await expect(f.reader.read(context, [])).resolves.toEqual([]);
  expect(f.access.checkFeature).toHaveBeenCalledWith(expect.anything(), 'catalog.enabled');
  expect(f.transaction).not.toHaveBeenCalled();
});

test.each(['catalog.enabled', 'catalog.prices.view', 'catalog.costs.view'])('requires %s before starting work', async gate => {
  const f = fixture();
  const allow = async (_, key) => key !== gate;
  f.access.checkPermission.mockImplementation(allow);
  f.access.checkFeature.mockImplementation(allow);
  for (const ids of [[], ['small']]) {
    await expect(f.reader.read(context, ids)).rejects.toMatchObject({ code: 'ACCESS_DENIED' });
  }
  expect(f.transaction).not.toHaveBeenCalled();
});

test('rejects tenant-only operations and malformed keys before reading', async () => {
  const f = fixture();
  await expect(f.reader.read({ ...context, organizationId: undefined }, ['small']))
    .rejects.toMatchObject({ code: 'ACCESS_DENIED' });
  for (const keys of ['small', ['small', null], [''], ['small '], new Array(1)]) {
    await expect(f.reader.read(context, keys)).rejects.toMatchObject({ code: 'INVALID_COMMAND' });
  }
  expect(f.transaction).not.toHaveBeenCalled();
});

test.each([{ tenantId: 'other' }, { organizationId: 'east' }, { actor: { id: 'other', kind: 'user' } },
  { actor: { id: 'alice', kind: 'service' } }, { correlationId: 'other' }])('refuses a different unit %j', async patch => {
  const f = fixture();
  await expect(f.reader.read(context, ['small'], { context: { ...context, ...patch } }))
    .rejects.toMatchObject({ code: 'ACCESS_DENIED' });
  expect(f.loadPrices).not.toHaveBeenCalled();
});

test('rejects the whole batch for a duplicate, unexpected, malformed or out-of-scope row', async () => {
  for (const rows of [null, {}, [first, null], [first, first], [first, { ...second, variantId: 'SMALL' }],
    [first, { ...second, tenantId: 'Company' }], [first, { ...second, organizationId: 'east' }],
    [first, { ...second, retailPrice: 0 }], [first, { ...second, retailPriceCurrency: '' }],
    [first, { ...second, unitCost: undefined }], [first, { ...second, unitCostCurrency: {} }]]) {
    const f = fixture(rows);
    await expect(f.reader.read(context, ['small', 'Small'])).rejects.toMatchObject({ code: 'INVALID_SNAPSHOT' });
  }
});

test('sync and async Nest registrations isolate stores and join an open SQLite transaction', async () => {
  const { DatabaseSync } = require('node:sqlite');
  const { Module } = require('@nestjs/common');
  const { NestFactory } = require('@nestjs/core');
  const { createOrmHost } = require('@ever-co/nestjs-orm');

  function setup(amount) {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE prices (tenantId TEXT, organizationId TEXT, variantId TEXT, amount TEXT)');
    const insert = db.prepare('INSERT INTO prices VALUES (?, ?, ?, ?)');
    insert.run('company', 'west', 'small', amount);
    insert.run('company', 'east', 'small', '200');
    insert.run('Company', 'west', 'small', '300');
    const driver = { kind: 'typeorm', dialect: 'sqlite', connection: db, transaction: jest.fn(async work => {
      db.exec('BEGIN');
      try {
        const value = await work(db);
        db.exec('COMMIT');
        return value;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }) };
    const host = createOrmHost({ driver, outbox: { enqueue: async () => { throw new Error('unexpected write'); } } });
    const loadPrices = jest.fn(async (unit, ids) => {
      const sql = 'SELECT tenantId, organizationId, variantId, amount AS retailPrice FROM prices ' +
        'WHERE tenantId = ? AND organizationId = ? AND variantId IN (SELECT value FROM json_each(?))';
      return db.prepare(sql).all(unit.context.tenantId, unit.context.organizationId, JSON.stringify(ids))
        .map(row => ({ ...first, ...row }));
    });
    const access = { checkPermission: async () => true, checkFeature: async () => true };
    return { db, driver, options: { access, host, store: { loadPrices } } };
  }

  const a = setup('0'), b = setup('18.00');
  const SETTINGS = Symbol('settings');
  class Settings {}
  Module({ providers: [{ provide: SETTINGS, useValue: b.options }], exports: [SETTINGS] })(Settings);
  const apps = [];
  try {
    const boot = async root => {
      const app = await NestFactory.createApplicationContext(root, { logger: false, abortOnError: false });
      apps.push(app);
      return app.get(CatalogPriceReader);
    };
    const left = await boot(CatalogPriceModule.forRoot(a.options));
    const right = await boot(CatalogPriceModule.forRootAsync({
      imports: [Settings], inject: [SETTINGS], useFactory: async options => options,
    }));
    const ids = ['Small', 'small', 'absent'];
    const results = await Promise.all([left.read(context, ids), right.read(context, ids)]);
    expect(results).toEqual([[first], [{ ...first, retailPrice: '18.00' }]]);
    await expect(a.options.host.transaction(context, async unit => {
      a.db.exec("UPDATE prices SET amount = '19.00'");
      expect(await left.read(context, ids, unit)).toEqual([{ ...first, retailPrice: '19.00' }]);
      expect(a.options.store.loadPrices.mock.calls.at(-1)[0]).toBe(unit);
      await expect(right.read(context, ids, unit)).rejects.toThrow('foreign transaction');
      throw new Error('abort fixture');
    })).rejects.toThrow('abort fixture');
    expect(await left.read(context, ids)).toEqual([first]);
    expect(a.driver.transaction).toHaveBeenCalledTimes(3);
    expect(b.driver.transaction).toHaveBeenCalledTimes(1);
    expect(b.options.store.loadPrices).toHaveBeenCalledTimes(1);
  } finally {
    for (const app of apps) await app.close();
    a.db.close();
    b.db.close();
  }
});
