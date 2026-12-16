// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

'use strict';
require('reflect-metadata');
const assert = require('node:assert/strict');
const { Module, Controller, Get, Inject } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { ModuleRegistryModule, MODULE_REGISTRY } = require('../packages/nestjs-module/dist/index.cjs');

const declaration = namespace => ({
  namespace, entities: [namespace], requires: [], migrations: [],
  permissions: [namespace + '.read'], features: [], schema: '',
});

class RegistryController {
  constructor(registry) { this.registry = registry; }
  list() { return this.registry.modules.map(m => m.namespace); }
}
Inject(MODULE_REGISTRY)(RegistryController, undefined, 0);
Controller('modules')(RegistryController);
Get()(RegistryController.prototype, 'list', Object.getOwnPropertyDescriptor(RegistryController.prototype, 'list'));

async function boot(registration, expected) {
  class Host {}
  Module({ imports: [registration], controllers: [RegistryController] })(Host);
  const app = await NestFactory.create(Host, { logger: false, abortOnError: false });
  try {
    await app.listen(0, '127.0.0.1');
    const response = await fetch((await app.getUrl()) + '/modules');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), [expected]);
    assert(Object.isFrozen(app.get(MODULE_REGISTRY)));
  } finally { await app.close(); }
}

async function main() {
  const selected = Symbol('selected');
  class SelectionModule {}
  Module({ providers: [{ provide: selected, useValue: 'catalog' }], exports: [selected] })(SelectionModule);
  await Promise.all([
    boot(ModuleRegistryModule.forRoot({ manifests: [declaration('stock')] }), 'stock'),
    boot(ModuleRegistryModule.forRootAsync({
      imports: [SelectionModule], inject: [selected],
      useFactory: async name => ({ manifests: [declaration(name)] }),
    }), 'catalog'),
  ]);
  console.log('Two independent HTTP hosts resolved distinct synchronous and asynchronous module registries');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
