// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Module, Controller, Get, Inject } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import cjs from '../packages/nestjs-migrations/dist/index.cjs';
import * as esm from '../packages/nestjs-migrations/dist/index.js';

const sql = 'CREATE TABLE catalog AS SELECT ? AS label';
const digest = value => createHash('sha256').update(value).digest('hex');
const record = {
  id: 'SeedCatalog', owner: 'catalog', timestamp: 1740811220961,
  checksum: digest(sql), tables: ['catalog'], budget: 1,
};
const inputs = label => [{
  id: record.id, entry: 'seed.sql',
  files: [
    { path: 'seed.sql', checksum: digest(sql) },
    { path: 'label.txt', checksum: digest(label) },
  ],
}];

const readHistory = Symbol('readHistory');
class Status {
  constructor(history) { this.history = history; }
  pending() { return { pending: cjs.planMigrations([record], this.history()).length }; }
}
Inject(readHistory)(Status, undefined, 0);
Controller('status')(Status);
Get()(Status.prototype, 'pending', Object.getOwnPropertyDescriptor(Status.prototype, 'pending'));

async function check(db) {
  db.exec('CREATE TABLE ledger (entry TEXT NOT NULL, inputs TEXT NOT NULL)');
  const rows = () => db.prepare('SELECT entry, inputs FROM ledger ORDER BY rowid').all();
  const history = () => rows().map(row => JSON.parse(row.entry));
  const options = { logger: false, abortOnError: false };
  let locked = false;
  let leases = 0;
  let writes = 0;

  async function release(review, label) {
    const staged = inputs(label);
    // This fixture owns the only connection. All operator contexts share its exclusive lease.
    const host = {
      async withLock(work) {
        assert(!locked);
        locked = true;
        leases++;
        try {
          return await work({
            async applied() {
              // A new review can match new bytes even though the same entry ran with different data.
              for (const row of rows()) esm.verifyMigrationInputs([record], JSON.parse(row.inputs), staged);
              return history();
            },
            async applyAndRecord(entry) {
              assert.deepEqual(entry, record);
              db.exec('BEGIN IMMEDIATE');
              try {
                db.prepare(sql).run(label);
                db.prepare('INSERT INTO ledger VALUES (?, ?)').run(JSON.stringify(entry), JSON.stringify(review));
                db.exec('COMMIT');
                writes++;
              } catch (error) {
                db.exec('ROLLBACK');
                throw error;
              }
            },
          });
        } finally { locked = false; }
      },
    };
    class Operator {}
    Module({ providers: [{ provide: cjs.MIGRATION_HOST, useValue: host }] })(Operator);
    const context = await NestFactory.createApplicationContext(Operator, options);
    try {
      return await esm.runVerifiedMigrations([record], review, staged, context.get(esm.MIGRATION_HOST));
    } finally { await context.close(); }
  }

  // The HTTP app can inspect the ledger. Only the separate release context gets the writer.
  class App {}
  Module({ providers: [{ provide: readHistory, useValue: history }], controllers: [Status] })(App);
  const app = await NestFactory.create(App, options);
  try {
    await app.listen(0, '127.0.0.1');
    assert.throws(() => app.get(esm.MIGRATION_HOST), /could not find .*nestjs-migrations\/host/);
    const url = (await app.getUrl()) + '/status';
    async function status(pending) {
      const before = db.prepare('SELECT total_changes() AS n').get().n;
      const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { pending });
      assert.equal(db.prepare('SELECT total_changes() AS n').get().n, before);
    }
    const reviewed = inputs('original');
    await status(1);
    await assert.rejects(release(reviewed, 'changed'), /Migration input mismatch/);
    assert.deepEqual([leases, writes], [0, 0]);
    assert.deepEqual(await release(reviewed, 'original'), [record]);
    await status(0);
    assert.deepEqual([leases, writes], [1, 1]);
    await assert.rejects(release(inputs('changed'), 'changed'), /Migration input mismatch/);
    assert.deepEqual([leases, writes, locked], [2, 1, false]);
    assert.deepEqual(await release(reviewed, 'original'), []);
    await status(0);
    assert.deepEqual([leases, writes, locked], [3, 1, false]);
    assert.deepEqual(history(), [record]);
    assert.deepEqual(db.prepare('SELECT label FROM catalog').all().map(row => row.label), ['original']);
  } finally { await app.close(); }
}

const db = new DatabaseSync(':memory:');
try { await check(db); } finally { db.close(); }
