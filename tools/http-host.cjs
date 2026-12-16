// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
'use strict';

require('reflect-metadata');
const assert = require('node:assert/strict');
const { Module, Controller, Get, Query, ForbiddenException, HttpException } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { HttpErrorFilter, PageQueryPipe, ApiException } = require('../packages/nestjs-http/dist/index.cjs');

class FixtureError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

async function probe({ DomainError, isDomainError }) {
  class Items {
    list(page) { return page; }
    domain() { throw new DomainError('STOCK_LOW', 'PRIVATE', { field: 'PRIVATE' }); }
    unmapped() { throw new DomainError('UNLISTED', 'PRIVATE'); }
    spoof() { throw { code: 'STOCK_LOW', message: 'PRIVATE' }; }
    private() { throw new Error('PRIVATE'); }
    upstream() { throw new HttpException({ message: 'PRIVATE', query: 'PRIVATE' }, 503); }
    conflict() { throw new ApiException(409, 'STOCK_LOW'); }
    denied() { throw new ForbiddenException('PRIVATE'); }
  }
  Controller('items')(Items);
  Query(new PageQueryPipe())(Items.prototype, 'list', 0);
  for (const name of ['list', 'domain', 'unmapped', 'spoof', 'private', 'upstream', 'conflict', 'denied']) {
    Get(name)(Items.prototype, name, Object.getOwnPropertyDescriptor(Items.prototype, name));
  }
  class App {}
  Module({ controllers: [Items] })(App);
  const app = await NestFactory.create(App, { logger: false, abortOnError: false });
  try {
    app.useGlobalFilters(new HttpErrorFilter({
      adapter: app.getHttpAdapter(), isDomainError,
      rules: [{ code: 'STOCK_LOW', status: 409, message: 'Stock unavailable' }],
      context: () => ({ traceId: 'server-owned', path: '/items/:operation' }),
    }));
    await app.listen(0, '127.0.0.1');
    const base = (await app.getUrl()) + '/items/';
    const get = async (path, expected) => {
      const response = await fetch(base + path, {
        signal: AbortSignal.timeout(10000), headers: { 'x-request-id': 'PRIVATE' },
      });
      const json = await response.json();
      assert.equal(response.status, expected);
      assert(!JSON.stringify(json).includes('PRIVATE'));
      return json;
    };
    assert.deepEqual(await get('list', 200), { number: 1, limit: 20 });
    assert.deepEqual(await get('list?limit=5&before=xyz', 200), { before: 'xyz', limit: 5 });
    for (const [path, status, code] of [
      ['domain?token=PRIVATE', 409, 'STOCK_LOW'], ['conflict', 409, 'STOCK_LOW'],
      ['denied', 403, 'HTTP_ERROR'], ['list?limit=1&limit=2', 400, 'HTTP_ERROR'],
      ['list?number=1&after=x', 400, 'HTTP_ERROR'], ['list?limit=20junk', 400, 'HTTP_ERROR'],
      ['unmapped', 500, 'INTERNAL_ERROR'], ['private', 500, 'INTERNAL_ERROR'],
      ['spoof', 500, 'INTERNAL_ERROR'], ['upstream', 503, 'INTERNAL_ERROR'],
    ]) {
      const body = await get(path, status);
      assert.equal(body.statusCode, status);
      assert.equal(body.code, code);
      assert.equal(body.traceId, 'server-owned');
      assert.equal(body.path, '/items/:operation');
      if (code === 'STOCK_LOW') assert.equal(body.message, 'Stock unavailable');
    }
    console.log('HTTP host passed 12 requests with strict pages, error mapping and redaction');
  } finally { await app.close(); }
}

module.exports = { probe };
if (require.main === module) {
  probe({ DomainError: FixtureError, isDomainError: value => value instanceof FixtureError })
    .catch(error => { console.error(error); process.exitCode = 1; });
}
