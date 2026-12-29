// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

'use strict';

require('reflect-metadata');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { Controller, Get, HttpException, Inject, Module, Param } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const load = createRequire(resolve(__dirname, '../packages/catalog/package.json'));
const { CatalogError, CatalogModule, CatalogService, CatalogPriceModule, CatalogPriceReader } =
  load('@ever-co/catalog-nestjs');
const { createOrmHost } = load('@ever-co/nestjs-orm');

const unexpected = () => { throw new Error('Unexpected operation in read fixture'); };
const scope = {
  tenantId: 'company', organizationId: 'west', actor: { id: 'reader', kind: 'user' },
  permissions: ['catalog.products.view'], locale: 'en', correlationId: 'catalog-read',
};
const pricing = { ...scope, permissions: ['catalog.prices.view', 'catalog.costs.view'] };
// Synthetic callers selected only by this loopback test.
const views = new Map([
  ['west', pricing],
  ['east', { ...pricing, organizationId: 'east' }],
  ['disabled', { ...pricing, organizationId: 'closed' }],
  ['retail', { ...scope, permissions: ['catalog.prices.view'] }],
]);
const access = {
  checkPermission: async (ctx, key) => ctx.permissions.includes(key),
  checkFeature: async (ctx, key) => key === 'catalog.enabled' && ctx.organizationId !== 'closed',
};

function setup(db, trace) {
  db.exec(`
    CREATE TABLE entries (
      tenantId TEXT, organizationId TEXT, sku TEXT, revision TEXT,
      retailPrice TEXT, unitCost TEXT, PRIMARY KEY (tenantId, organizationId, sku)
    ) STRICT;
    INSERT INTO entries VALUES
      ('company', 'west', 'A', 'v1', '0', '8.42'),
      ('company', 'west', 'B', 'v2', NULL, '2.40'),
      ('company', 'east', 'A', 'v3', '12.340000', '9.00'),
      ('other', 'west', 'A', 'v4', '91', '80'),
      ('other', 'west', 'C', 'v5', '70', '60');
    PRAGMA query_only = ON;
  `);
  const host = createOrmHost({
    driver: {
      // The fixture supplies the transaction driver directly using Node's SQLite connection.
      kind: 'typeorm', dialect: 'sqlite', connection: db,
      async transaction(work) {
        db.exec('BEGIN');
        trace.push('begin');
        try {
          const result = await work(db);
          db.exec('COMMIT');
          trace.push('commit');
          return result;
        } catch (error) {
          db.exec('ROLLBACK');
          trace.push('rollback');
          throw error;
        }
      },
    },
    outbox: { enqueue: unexpected },
  });
  const entries = host.bind('organization', manager => ({
    fields: ['sku'],
    async find(branches) {
      assert.equal(manager.isTransaction, true);
      const { tenantId, organizationId } = branches[0];
      assert(branches.every(row => row.tenantId === tenantId && row.organizationId === organizationId));
      trace.push([tenantId, organizationId, branches.map(row => row.sku)]);
      return manager.prepare(`
        SELECT tenantId, organizationId, sku AS variantId, revision, retailPrice, unitCost,
               'USD' AS retailPriceCurrency, 'USD' AS unitCostCurrency
        FROM entries WHERE tenantId=? AND organizationId=? AND sku IN (SELECT value FROM json_each(?))
        ORDER BY sku
      `).all(tenantId, organizationId, JSON.stringify(branches.map(row => row.sku)));
    },
    insert: unexpected, update: unexpected, remove: unexpected,
  }));
  const store = {
    async load(unit, { productId }) {
      const [row] = await unit.repository(entries).find([{ sku: productId }]);
      return row ? {
        tenantId: row.tenantId, organizationId: row.organizationId, productId, revision: row.revision,
        enabled: true, lifecycleActive: true, product: [], variant: null,
      } : null;
    },
    channel: unexpected, commit: unexpected,
    loadPrices: (unit, ids) => unit.repository(entries).find(ids.map(sku => ({ sku }))),
  };
  return { host, access, store };
}

class Reads {
  constructor(catalog, prices) {
    this.catalog = catalog;
    this.prices = prices;
  }
  async snapshot(id) {
    try {
      const { productId, revision } = await this.catalog.read(scope, { productId: id });
      return { productId, revision };
    } catch (error) {
      if (error instanceof CatalogError && error.code === 'SUBJECT_NOT_FOUND') throw new HttpException(error.code, 404);
      throw error;
    }
  }
  async amounts(view) {
    const ctx = views.get(view) ?? scope;
    try {
      const rows = await this.prices.read(ctx, ['B', 'C', 'A', 'B']);
      return rows.map(({ variantId, retailPrice, retailPriceCurrency }) => ({ variantId, retailPrice, retailPriceCurrency }));
    } catch (error) {
      if (error instanceof CatalogError && error.code === 'ACCESS_DENIED') throw new HttpException(error.code, 403);
      throw error;
    }
  }
}
Inject(CatalogService)(Reads, undefined, 0);
Inject(CatalogPriceReader)(Reads, undefined, 1);
Controller()(Reads);
for (const [method, key] of [['snapshot', 'id'], ['amounts', 'view']]) {
  Param(key)(Reads.prototype, method, 0);
  Get(method + '/:' + key)(Reads.prototype, method, Object.getOwnPropertyDescriptor(Reads.prototype, method));
}

async function main() {
  const db = new DatabaseSync(':memory:');
  const trace = [];
  let app;
  try {
    const options = setup(db, trace);
    class Root {}
    Module({
      imports: [
        CatalogModule.forRoot({ ...options, now: unexpected, eventId: unexpected,
          rules: { planPublications: unexpected, listingDecision: unexpected } }),
        CatalogPriceModule.forRootAsync({ useFactory: async () => options }),
      ],
      controllers: [Reads],
    })(Root);
    app = await NestFactory.create(Root, { logger: false, abortOnError: false });
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    async function check(path, status, expected, steps) {
      trace.length = 0;
      const response = await fetch(base + path);
      assert.equal(response.status, status, path);
      assert.deepEqual(await response.json(), expected, path);
      assert.deepEqual(trace, steps, path);
      assert.equal(db.isTransaction, false);
    }
    const west = ids => ['company', 'west', ids];
    for (const view of ['viewer', 'retail', 'disabled']) {
      await check('/amounts/' + view, 403, { statusCode: 403, message: 'ACCESS_DENIED' }, []);
    }
    await check('/snapshot/C', 404, { statusCode: 404, message: 'SUBJECT_NOT_FOUND' },
      ['begin', west(['C']), 'rollback']);
    await check('/snapshot/A', 200, { productId: 'A', revision: 'v1' }, ['begin', west(['A']), 'commit']);
    await check('/amounts/west', 200, [
      { variantId: 'B', retailPrice: null, retailPriceCurrency: 'USD' },
      { variantId: 'A', retailPrice: '0', retailPriceCurrency: 'USD' },
    ], ['begin', west(['B', 'C', 'A']), 'commit']);
    await check('/amounts/east', 200, [
      { variantId: 'A', retailPrice: '12.340000', retailPriceCurrency: 'USD' },
    ], ['begin', ['company', 'east', ['B', 'C', 'A']], 'commit']);
    console.log('Catalog and price readers served scoped HTTP requests against SQLite');
  } finally {
    try { await app?.close(); } finally { db.close(); }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
