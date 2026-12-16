// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

'use strict';
require('reflect-metadata');
const assert = require('node:assert/strict');
const { Module, Controller, Get, Inject } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const load = createRequire(resolve(__dirname, '../packages/nestjs-orm/package.json'));
const { OrmHostModule, ORM_HOST, createOrmHost } = load('@ever-co/nestjs-orm');

const context = {
  tenantId: 'north', actor: { id: 'user', kind: 'user' },
  permissions: [], locale: 'en', correlationId: 'run',
};
const options = kind => ({
  driver: { kind, dialect: 'sqlite', connection: {}, transaction: async work => work({ kind }) },
  outbox: { enqueue: async () => {} },
});

class Probe {
  constructor(host) {
    this.host = host;
    this.binding = host.bind('tenant', manager => ({
      fields: ['id'],
      insert: async row => ({ ...row, driver: manager.kind }),
    }));
  }
  run() {
    return this.host.transaction(context, unit => unit.repository(this.binding).insert({ id: 1 }));
  }
}
Inject(ORM_HOST)(Probe, undefined, 0);
Controller('probe')(Probe);
Get()(Probe.prototype, 'run', Object.getOwnPropertyDescriptor(Probe.prototype, 'run'));

async function boot(registration, driver) {
  class App {}
  Module({ imports: [registration], controllers: [Probe] })(App);
  const app = await NestFactory.create(App, { logger: false, abortOnError: false });
  try {
    await app.listen(0, '127.0.0.1');
    const response = await fetch((await app.getUrl()) + '/probe');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { id: 1, tenantId: 'north', driver });
  } finally { await app.close(); }
}

async function main() {
  // The two loader paths must use the same per-connection queue.
  const esm = await import('../packages/nestjs-orm/dist/index.js');
  assert.equal(esm.createOrmHost, createOrmHost);
  const selected = Symbol('selected');
  class Configuration {}
  Module({ providers: [{ provide: selected, useValue: 'mikro-orm' }], exports: [selected] })(Configuration);
  await Promise.all([
    boot(OrmHostModule.forRoot(options('typeorm')), 'typeorm'),
    boot(OrmHostModule.forRootAsync({
      imports: [Configuration], inject: [selected], useFactory: async kind => options(kind),
    }), 'mikro-orm'),
  ]);
  console.log('Synchronous and injected ORM hosts served independent scoped requests');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
