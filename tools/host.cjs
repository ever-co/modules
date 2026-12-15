// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
'use strict';

require('reflect-metadata');
const assert = require('node:assert/strict');
const { Module, Controller, Get, Inject, Scope, UnauthorizedException } = require('@nestjs/common');
const { NestFactory, REQUEST } = require('@nestjs/core');
const { EXECUTION_CONTEXT, createExecutionContext } = require('../packages/nestjs-context/dist/index.cjs');

// Synthetic identities only. An untrusted tenant header must never select the scope.
const identities = new Map([
  ['Bearer test-alpha', { tenantId: 'north', organizationId: 'alpha' }],
  ['Bearer test-beta', { tenantId: 'south', organizationId: 'beta' }],
]);

class ScopeController {
  constructor(provider) { this.provider = provider; }
  async getScope() {
    await new Promise(resolve => setImmediate(resolve));
    const { tenantId, organizationId, correlationId } = this.provider.current();
    return { tenantId, organizationId, correlationId };
  }
}

Inject(EXECUTION_CONTEXT)(ScopeController, undefined, 0);
Controller('scope')(ScopeController);
Get()(ScopeController.prototype, 'getScope', Object.getOwnPropertyDescriptor(ScopeController.prototype, 'getScope'));

class TestHost {}
Module({
  controllers: [ScopeController],
  providers: [{
    provide: EXECUTION_CONTEXT,
    scope: Scope.REQUEST,
    inject: [REQUEST],
    useFactory: req => ({
      current: () => {
        const scope = identities.get(req.headers.authorization);
        if (!scope) throw new UnauthorizedException();
        return createExecutionContext({
          ...scope, actor: { id: 'operator', kind: 'user' }, permissions: ['stock.read'],
          locale: 'en-US', correlationId: req.headers['x-request-id'],
        });
      },
    }),
  }],
})(TestHost);

async function main() {
  const app = await NestFactory.create(TestHost, { logger: false, abortOnError: false });
  try {
    await app.listen(0, '127.0.0.1');
    const url = (await app.getUrl()) + '/scope';
    const tokens = [...identities.keys()];
    await Promise.all(Array.from({ length: 24 }, async (_, index) => {
      const authorization = tokens[index % tokens.length];
      const correlationId = 'req-' + index;
      const response = await fetch(url, {
        headers: { authorization, 'x-request-id': correlationId, 'x-tenant-id': 'spoof' },
        signal: AbortSignal.timeout(10000),
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { ...identities.get(authorization), correlationId });
    }));
    const rejected = await fetch(url, { signal: AbortSignal.timeout(10000) });
    assert.equal(rejected.status, 401);
    await rejected.body.cancel();
    console.log('Bare host passed 24 interleaved requests and rejected anonymous access');
  } finally {
    await app.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
