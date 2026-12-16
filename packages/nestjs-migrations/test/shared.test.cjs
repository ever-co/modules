// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { quoteIdentifierFor, planMigrations } = require('../dist/index.cjs');
const { identifiers, records, plans, invalid } = require('../../../spec/migrations/vectors/ledger.json');

test.each(identifiers)('quoted name %#', ({ driver, name, expected }) => {
  const quote = () => quoteIdentifierFor(driver, name);
  if (expected === null) expect(quote).toThrow();
  else expect(quote()).toEqual(expected);
});

test.each(invalid)('invalid record %#', item => {
  expect(() => planMigrations([item], [])).toThrow();
  expect(() => planMigrations([], [item])).toThrow();
});

test.each(plans)('ordered ledger %#', ({ release, history, pending }) => {
  const expand = keys => keys.map(k => records[k]);
  const plan = () => planMigrations(expand(release), expand(history));
  if (pending === null) expect(plan).toThrow();
  else expect(plan()).toEqual(expand(pending));
});
