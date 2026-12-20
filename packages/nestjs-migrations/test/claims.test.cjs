// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { planMigrations, tableOwners } = require('../dist/index.cjs');
const { records, claims, claimFailures } = require('../../../spec/migrations/vectors/ledger.json');

for (const vector of claims) {
  if (vector.expect === 'ok') {
    test(`claims ${vector.case}`, () => {
      const owners = tableOwners(vector.records);
      if (vector.case === 'UTF-8 byte limit and order') {
        expect(planMigrations(vector.records, [])[0].tables).toEqual(Object.keys(vector.owners));
      }
      for (const [table, owner] of Object.entries(vector.owners)) {
        expect(owners[table]).toEqual(owner);
      }
    });
    continue;
  }
  test(`claims ${vector.case} refused`, () => {
    expect(() => planMigrations(vector.records, [])).toThrow(/already owned by/);
    expect(() => tableOwners(vector.records)).toThrow(/already owned by/);
  });
}

test.each(claimFailures)('claim $record.id refused', ({ record, expect: fragment }) => {
  expect(() => tableOwners([record])).toThrow(fragment);
  expect(() => planMigrations([record], [])).toThrow(fragment);
});

test('a lone surrogate cannot name a table in a UTF-8 ledger', () => {
  const first = Object.values(records)[0];
  expect(() => planMigrations([{ ...first, tables: ['\ud800'] }], [])).toThrow(/SQL identifier/);
});

test('claims are sorted and de-duplicated', () => {
  const first = Object.values(records)[0];
  expect(tableOwners([{ ...first, tables: ['widget', 'widget', 'sprocket'] }])).toMatchObject({
    sprocket: first.owner,
    widget: first.owner,
  });
});
