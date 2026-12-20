// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

// Gap (2) of the sea-orm evidence (projects/ever-primitives/research/seaorm-vectors-2026-12/VECTORS.md): the
// rung suite comments that RESTRICT on a scope column stays allowed and then exercises only CASCADE
// (packages/nestjs-orm/test/rungs.test.cjs:91-94), so the sentence was a comment and no vector row could carry
// it. This suite owns the reference-action rule end to end, in a file of its own, so it touches no line of
// `test/rungs.test.cjs` or `src/entity.ts` that another lane is also editing.
const { defineEntityMapping } = require('../dist/index.cjs');

const order = references => ({
  table: 'order', scope: { level: 'tenant', tenant: 'tenantId', rungs: ['global', 'tenant'] }, primary: ['id'],
  indexes: [], references,
  columns: [{ name: 'tenantId', type: 'varchar', nullable: true },
    { name: 'stockId', type: 'varchar', nullable: true },
    { name: 'id', type: 'varchar', nullable: false }],
});
const scopeRef = (onDelete, onUpdate) =>
  ({ name: 'order_tenant', columns: ['tenantId'], target: 'tenant', targetColumns: ['id'], onDelete, onUpdate });
const mapping = input => () => defineEntityMapping(input);

test('an action that cannot null a scope column is accepted, RESTRICT included', () => {
  // The candidate row CASCADE-03 states both halves; only CASCADE was ever run.
  expect(defineEntityMapping(order([scopeRef('CASCADE', 'CASCADE')])).references[0].onDelete).toBe('CASCADE');
  expect(defineEntityMapping(order([scopeRef('RESTRICT', 'RESTRICT')])).references[0].onDelete).toBe('RESTRICT');
  // `NO ACTION` is the other non-nulling action, and the update side is checked exactly like the delete side.
  expect(defineEntityMapping(order([scopeRef('NO ACTION', 'RESTRICT')])).references[0].onUpdate).toBe('RESTRICT');
});

test('the one action that picks a rung by nulling is refused, on either side of the reference', () => {
  expect(mapping(order([scopeRef('SET NULL', 'CASCADE')]))).toThrow(/SET NULL on a scope column/);
  // The update side is the half no test in the suite covered: a driver may null a scope column on update too.
  expect(mapping(order([scopeRef('CASCADE', 'SET NULL')]))).toThrow(/SET NULL on a scope column/);
  // The same action on an ordinary column stays accepted, so nothing the kit took before is now refused.
  expect(defineEntityMapping(order([
    { name: 'order_stock', columns: ['stockId'], target: 'stock', targetColumns: ['id'], onDelete: 'SET NULL', onUpdate: 'CASCADE' },
  ])).references[0].onDelete).toBe('SET NULL');
});
