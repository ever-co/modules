// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

'use strict';
require('reflect-metadata');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { Module, Controller, Get, Inject } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { MoneyService, MoneyModule } = require('@ever-co/money-nestjs');
const { Money } = require('@ever-co/money');

const DISPLAY = Symbol('host.display');
const DB = Symbol('host.db');
class Settings {}
Module({ providers: [{ provide: DISPLAY, useValue: { withSymbol: true, symbol: 'B' } }], exports: [DISPLAY] })(Settings);

class ChargeController {
  constructor(service, db) { this.service = service; this.db = db; }
  quote() {
    const { amount, currency } = this.db.prepare('select amount, currency from charges where id = ?').get(1);
    const value = this.service.fromStorage(amount, currency);
    assert(value instanceof Money);
    return { amount: value.amount, formatted: this.service.format(value) };
  }
}
Inject(MoneyService)(ChargeController, undefined, 0);
Inject(DB)(ChargeController, undefined, 1);
Controller('charge')(ChargeController);
Get()(ChargeController.prototype, 'quote', Object.getOwnPropertyDescriptor(ChargeController.prototype, 'quote'));

async function boot(registration, expected) {
  const db = new DatabaseSync(':memory:');
  let app;
  try {
    db.exec('create table charges (id integer primary key, amount text, currency text)');
    db.prepare('insert into charges values (?, ?, ?)').run(1, '1234.505', 'USD');
    const schema = () => db.prepare('select name, sql from sqlite_schema order by name').all();
    const before = schema();
    class Feature {}
    Module({ controllers: [ChargeController], providers: [{ provide: DB, useValue: db }] })(Feature);
    class Host {}
    Module({ imports: [registration, Feature] })(Host);
    app = await NestFactory.create(Host, { logger: false, abortOnError: false });
    await app.listen(0, '127.0.0.1');
    const url = (await app.getUrl()) + '/charge';
    await Promise.all(Array.from({ length: 4 }, async () => {
      const response = await fetch(url);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { amount: '1234.505', formatted: expected });
    }));
    assert.deepEqual(schema(), before);
  } finally {
    try { await app?.close(); } finally { db.close(); }
  }
}

async function main() {
  const esm = await import('@ever-co/money-nestjs');
  assert.equal(esm.MoneyService, MoneyService);
  assert.equal(esm.MoneyModule, MoneyModule);
  assert.equal((await import('@ever-co/money')).Money, Money);
  const display = { withSymbol: true, symbol: 'A' };
  const sync = MoneyModule.forRoot({ display });
  display.symbol = 'changed';
  const deferred = MoneyModule.forRootAsync({
    imports: [Settings], inject: [DISPLAY], useFactory: async options => ({ display: options }),
  });
  await Promise.all([
    boot(MoneyModule, '1,234.51'),
    boot(sync, 'A 1,234.51'),
    boot(deferred, 'B 1,234.51'),
  ]);
  console.log('Money host passed 12 requests across three applications with unchanged SQLite schemas');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
