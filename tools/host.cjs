// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
'use strict';

require('reflect-metadata');
const assert = require('node:assert/strict');
const { Module, Controller, Get, Inject, Scope, UnauthorizedException, ForbiddenException } = require('@nestjs/common');
const { NestFactory, REQUEST } = require('@nestjs/core');
const { EXECUTION_CONTEXT, createExecutionContext } = require('../packages/nestjs-context/dist/index.cjs');

const { defineAccessManifest, isAllowed } = require('../packages/nestjs-access/dist/index.cjs');

const manifest = defineAccessManifest({
  namespace: 'stock', permissions: ['stock.read'], features: ['stock.enabled'],
});
const requirements = { allOf: ['stock.read'], features: ['stock.enabled'] };
const policy = {
  checkPermission: async (scope, key) => scope.permissions.includes(key),
  checkFeature: async (scope, key) => key === 'stock.enabled' && ['north', 'south'].includes(scope.tenantId),
};

// Synthetic identities only. An untrusted tenant header must never select the scope.
const identities = new Map([
  ['Bearer test-alpha', { tenantId: 'north', organizationId: 'alpha' }],
  ['Bearer test-beta', { tenantId: 'south', organizationId: 'beta' }],
]);

const forbidden = new Map([
  ['Bearer test-visitor', { tenantId: 'north', organizationId: 'alpha', permissions: [] }],
  ['Bearer test-disabled', { tenantId: 'east', organizationId: 'gamma', permissions: ['stock.read'] }],
]);

class ScopeController {
  constructor(provider) { this.provider = provider; }
  async getScope() {
    await new Promise(resolve => setImmediate(resolve));
    const scope = this.provider.current();
    if (!await isAllowed(manifest, scope, requirements, policy)) throw new ForbiddenException();
    const { tenantId, organizationId, correlationId } = scope;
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
        const scope = identities.get(req.headers.authorization) ?? forbidden.get(req.headers.authorization);
        if (!scope) throw new UnauthorizedException();
        return createExecutionContext({
          permissions: ['stock.read'], ...scope, actor: { id: 'operator', kind: 'user' },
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
    for (const authorization of forbidden.keys()) {
      const denied = await fetch(url, {
        headers: { authorization, 'x-request-id': 'denied', 'x-tenant-id': 'north', 'x-permissions': 'stock.read' },
        signal: AbortSignal.timeout(10000),
      });
      assert.equal(denied.status, 403);
      await denied.body.cancel();
    }
    const rejected = await fetch(url, { signal: AbortSignal.timeout(10000) });
    assert.equal(rejected.status, 401);
    await rejected.body.cancel();
    console.log('Bare host passed 24 interleaved requests and denied unprivileged, disabled and anonymous requests');
  } finally {
    await app.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
