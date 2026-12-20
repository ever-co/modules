// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { defineEntityMapping, defineEntityCatalog, indexDdl } = require('../dist/index.cjs');

// Every predicate below is copied from a real unique index in the host's migrations, read at
// ever-co/gauzy 1019b07125 by research/storage-index-2026-12/INDEX-SURVEY.md §2 and §6.
const mapping = () => ({
  table: 'webhook_delivery',
  scope: { level: 'organization', tenant: 'tenantId', organization: 'organizationId' },
  columns: [
    { name: 'id', type: 'varchar', nullable: false },
    { name: 'tenantId', type: 'varchar', nullable: false },
    { name: 'organizationId', type: 'varchar', nullable: false },
    { name: 'subscriptionId', type: 'varchar', nullable: false },
    { name: 'eventId', type: 'varchar', nullable: false },
    { name: 'status', type: 'varchar', nullable: false },
    { name: 'attempt', type: 'integer', nullable: false },
    { name: 'isPrimary', type: 'boolean', nullable: false, default: false },
    { name: 'amount', type: 'decimal', precision: 26, scale: 12, nullable: false },
    { name: 'createdAt', type: 'datetime', nullable: false, default: 'now' },
    { name: 'deletedAt', type: 'datetime', nullable: true },
  ],
  primary: ['id'],
  indexes: [{ name: 'UQ_webhook_delivery', columns: ['subscriptionId', 'eventId'], unique: true }],
  references: [],
});

test.each([
  ['"deletedAt" IS NULL', [{ column: 'deletedAt', op: 'is-null' }]],
  ['"tokenHash" IS NOT NULL', [{ column: 'status', op: 'is-not-null' }]],
  ['"isPrimary" = true AND "deletedAt" IS NULL', [
    { column: 'isPrimary', op: 'eq', value: true },
    { column: 'deletedAt', op: 'is-null' },
  ]],
  ['"status" <> \'REVOKED\' AND "deletedAt" IS NULL', [
    { column: 'status', op: 'not-eq', value: 'REVOKED' },
    { column: 'deletedAt', op: 'is-null' },
  ]],
  ['"status" IN (\'PENDING\',\'RUNNING\',\'COMPENSATING\') AND "deletedAt" IS NULL', [
    { column: 'status', op: 'in', values: ['PENDING', 'RUNNING', 'COMPENSATING'] },
    { column: 'deletedAt', op: 'is-null' },
  ]],
  ['"status" NOT IN (\'CANCELED\', \'ERROR\', \'EXPIRED\') AND "deletedAt" IS NULL', [
    { column: 'status', op: 'not-in', values: ['CANCELED', 'ERROR', 'EXPIRED'] },
    { column: 'deletedAt', op: 'is-null' },
  ]],
  ['"attempt" = 0 AND "deletedAt" IS NULL', [
    { column: 'attempt', op: 'eq', value: 0 },
    { column: 'deletedAt', op: 'is-null' },
  ]],
  ['"isPrimary" = true AND "deletedAt" IS NULL AND "status" <> \'DESKTOP\'', [
    { column: 'isPrimary', op: 'eq', value: true },
    { column: 'deletedAt', op: 'is-null' },
    { column: 'status', op: 'not-eq', value: 'DESKTOP' },
  ]],
])('accepts the covering predicate %s', (shape, where) => {
  const input = mapping();
  input.indexes[0] = { name: 'UQ_webhook_delivery', columns: ['subscriptionId', 'eventId'], unique: true, where };
  const declared = defineEntityMapping(input);
  expect(declared).toEqual(input);
  const index = declared.indexes[0];
  expect(Object.isFrozen(index.where)).toBe(true);
  index.where.forEach(test => {
    expect(Object.isFrozen(test)).toBe(true);
    if (test.values !== undefined) expect(Object.isFrozen(test.values)).toBe(true);
  });
});

test('keeps an index without a predicate free of the field', () => {
  const declared = defineEntityMapping(mapping());
  expect(declared.indexes[0].where).toBeUndefined();
  expect(Object.hasOwn(declared.indexes[0], 'where')).toBe(false);
});

const refused = [
  {
    shape: 'an index predicate stated as SQL text',
    error: /Invalid mapping index predicate$/,
    edit: m => { m.indexes[0].where = 'deletedAt IS NULL'; },
  },
  {
    shape: 'an index predicate stated as one object',
    error: /Invalid mapping index predicate$/,
    edit: m => { m.indexes[0].where = { column: 'deletedAt', op: 'is-null' }; },
  },
  { shape: 'an empty covering predicate', error: /Invalid mapping empty index predicate$/, edit: m => { m.indexes[0].where = []; } },
  {
    shape: 'a predicate column the mapping does not declare',
    error: /Invalid mapping unknown column$/,
    edit: m => { m.indexes[0].where = [{ column: 'deleted', op: 'is-null' }]; },
  },
  {
    shape: 'a COALESCE expression column',
    error: /Invalid mapping identifier$/,
    edit: m => {
      m.indexes[0].where = [{ column: 'COALESCE("organizationId", \'00000000-0000-0000-0000-000000000000\')', op: 'is-null' }];
    },
  },
  {
    shape: 'a function call in place of a column',
    error: /Invalid mapping identifier$/,
    edit: m => { m.indexes[0].where = [{ column: 'to_tsvector(\'simple\', "content")', op: 'is-not-null' }]; },
  },
  {
    shape: 'an OR test',
    error: /Invalid mapping index predicate op$/,
    edit: m => { m.indexes[0].where = [{ column: 'status', op: 'or' }]; },
  },
  {
    shape: 'a NOT test',
    error: /Invalid mapping index predicate op$/,
    edit: m => { m.indexes[0].where = [{ column: 'status', op: 'not', value: 'NEW' }]; },
  },
  {
    shape: 'a LIKE test',
    error: /Invalid mapping index predicate op$/,
    edit: m => { m.indexes[0].where = [{ column: 'status', op: 'like', value: 'NEW%' }]; },
  },
  {
    shape: 'a BETWEEN test',
    error: /Invalid mapping index predicate op$/,
    edit: m => { m.indexes[0].where = [{ column: 'attempt', op: 'between', values: [1, 3] }]; },
  },
  {
    shape: 'a value on a null test',
    error: /Invalid mapping index predicate value$/,
    edit: m => { m.indexes[0].where = [{ column: 'deletedAt', op: 'is-null', value: 1 }]; },
  },
  {
    shape: 'an equality without a value',
    error: /Invalid mapping index predicate value$/,
    edit: m => { m.indexes[0].where = [{ column: 'status', op: 'eq' }]; },
  },
  {
    shape: 'an IN without a list',
    error: /Invalid mapping index predicate value$/,
    edit: m => { m.indexes[0].where = [{ column: 'status', op: 'in' }]; },
  },
  {
    shape: 'an empty IN list',
    error: /Invalid mapping index predicate values$/,
    edit: m => { m.indexes[0].where = [{ column: 'status', op: 'in', values: [] }]; },
  },
  {
    shape: 'a comparison of two columns',
    error: /Invalid mapping index predicate value$/,
    edit: m => { m.indexes[0].where = [{ column: 'status', op: 'eq', value: { column: 'eventId' } }]; },
  },
  {
    shape: 'a decimal comparison',
    error: /Invalid mapping index predicate value$/,
    edit: m => { m.indexes[0].where = [{ column: 'amount', op: 'eq', value: '1.5' }]; },
  },
  {
    shape: 'a timestamp comparison',
    error: /Invalid mapping index predicate value$/,
    edit: m => { m.indexes[0].where = [{ column: 'createdAt', op: 'not-eq', value: '2026-01-01 00:00:00' }]; },
  },
  {
    shape: 'a boolean literal on a text column',
    error: /Invalid mapping index predicate value$/,
    edit: m => { m.indexes[0].where = [{ column: 'status', op: 'eq', value: true }]; },
  },
  {
    shape: 'a text literal on a boolean column',
    error: /Invalid mapping index predicate value$/,
    edit: m => { m.indexes[0].where = [{ column: 'isPrimary', op: 'eq', value: 'true' }]; },
  },
  {
    shape: 'a text literal on an integer column',
    error: /Invalid mapping index predicate value$/,
    edit: m => { m.indexes[0].where = [{ column: 'attempt', op: 'eq', value: '7' }]; },
  },
  {
    shape: 'a fractional integer comparison',
    error: /Invalid mapping index predicate value$/,
    edit: m => { m.indexes[0].where = [{ column: 'attempt', op: 'eq', value: 1.5 }]; },
  },
  {
    shape: 'a predicate option named predicate',
    error: /Invalid mapping unsupported field$/,
    edit: m => { m.indexes[0].predicate = '"deletedAt" IS NULL'; },
  },
  {
    shape: 'a predicate option named filter',
    error: /Invalid mapping unsupported field$/,
    edit: m => { m.indexes[0].filter = { column: 'deletedAt', op: 'is-null' }; },
  },
  { shape: 'an index method', error: /Invalid mapping unsupported field$/, edit: m => { m.indexes[0].using = 'gin'; } },
  {
    shape: 'a null-distinctness option',
    error: /Invalid mapping unsupported field$/,
    edit: m => { m.indexes[0].nullsNotDistinct = true; },
  },
  {
    shape: 'a tablespace',
    error: /Invalid mapping unsupported field$/,
    edit: m => { m.indexes[0].tablespace = 'fast'; },
  },
];

test.each(refused)('refuses $shape', ({ shape, edit, error }) => {
  const input = mapping();
  edit(input);
  expect(() => defineEntityMapping(input)).toThrow(error);
});

const declared = index => {
  const input = mapping();
  input.indexes[0] = index;
  const entity = defineEntityMapping(input);
  return [entity, entity.indexes[0]];
};

test('renders the host partial unique index for Postgres and SQLite alike', () => {
  // core:migrations/1790000000040-CreateWebhookTables.ts:125 (Postgres section) and :203 (SQLite section),
  // identical text at this pin.
  const [entity, index] = declared({
    name: 'UQ_webhook_delivery', columns: ['subscriptionId', 'eventId'], unique: true,
    where: [{ column: 'deletedAt', op: 'is-null' }],
  });
  const statement = 'CREATE UNIQUE INDEX "UQ_webhook_delivery" ON "webhook_delivery" ' +
    '("subscriptionId", "eventId") WHERE "deletedAt" IS NULL';
  expect(indexDdl(entity, index, 'postgres')).toBe(statement);
  expect(indexDdl(entity, index, 'sqlite')).toBe(statement);
});

test('renders every test the host joins with AND, in the declared order', () => {
  // The boolean and not-equal atoms of core:migrations/1791000018800-AddTimeLogOneRunningTimerPerEmployee.ts:167
  // and the NOT IN list of plugins/payment/src/lib/migrations/1791000000280-CreatePaymentTables.ts:214.
  const [entity, index] = declared({
    name: 'UQ_delivery_live', columns: ['subscriptionId'], unique: true,
    where: [
      { column: 'isPrimary', op: 'eq', value: true },
      { column: 'status', op: 'not-in', values: ['CANCELED', 'ERROR', 'EXPIRED'] },
      { column: 'attempt', op: 'not-eq', value: 0 },
      { column: 'deletedAt', op: 'is-null' },
    ],
  });
  expect(indexDdl(entity, index, 'postgres')).toBe(
    'CREATE UNIQUE INDEX "UQ_delivery_live" ON "webhook_delivery" ("subscriptionId") WHERE "isPrimary" = true ' +
    'AND "status" NOT IN (\'CANCELED\', \'ERROR\', \'EXPIRED\') AND "attempt" <> 0 AND "deletedAt" IS NULL');
});

test.each(['postgres', 'sqlite'])(
  'renders a non-unique partial index for %s without inventing uniqueness', dialect => {
    const [entity, index] = declared({
      name: 'IDX_delivery_open', columns: ['status'], unique: false,
      where: [{ column: 'deletedAt', op: 'is-null' }],
    });
    expect(indexDdl(entity, index, dialect)).toBe(
      'CREATE INDEX "IDX_delivery_open" ON "webhook_delivery" ("status") WHERE "deletedAt" IS NULL');
  });

test('quotes a literal the way both dialects read it', () => {
  const [entity, index] = declared({
    name: 'UQ_delivery_status', columns: ['status'], unique: true,
    where: [{ column: 'status', op: 'eq', value: 'IT\'S ACTIVE' }, { column: 'deletedAt', op: 'is-null' }],
  });
  const statement = 'CREATE UNIQUE INDEX "UQ_delivery_status" ON "webhook_delivery" ("status") WHERE ' +
    '"status" = \'IT\'\'S ACTIVE\' AND "deletedAt" IS NULL';
  expect(indexDdl(entity, index, 'postgres')).toBe(statement);
  expect(indexDdl(entity, index, 'sqlite')).toBe(statement);
});

test('reports a dialect that cannot build the predicate instead of rendering the plain index', () => {
  // The host's MySQL sections declare 187 unique constraints and 0 carry a predicate:
  // plugins/cart/src/lib/database/migrations/1791000000660-AddCartTokenHashColumn.ts:139 is that plain stand-in.
  const [entity, index] = declared({
    name: 'UQ_commerce_cart_token_hash', columns: ['status'], unique: true,
    where: [{ column: 'status', op: 'is-not-null' }],
  });
  expect(() => indexDdl(entity, index, 'mysql')).toThrow(/Unsupported index dialect mysql/);
  expect(() => indexDdl(entity, index, 'oracle')).toThrow(/Unsupported index dialect oracle/);
  const [plain, covering] = declared({ name: 'UQ_delivery_status', columns: ['status'], unique: true });
  expect(indexDdl(plain, covering, 'mysql')).toBe(
    'CREATE UNIQUE INDEX "UQ_delivery_status" ON "webhook_delivery" ("status")');
});

const cart = () => ({
  table: 'commerce_cart',
  scope: { level: 'global' },
  columns: [
    { name: 'id', type: 'varchar', nullable: false },
    { name: 'tokenHash', type: 'varchar', nullable: true },
  ],
  primary: ['id'],
  indexes: [{
    name: 'UQ_commerce_cart_token_hash', columns: ['tokenHash'], unique: true,
    where: [{ column: 'tokenHash', op: 'is-not-null' }],
  }],
  references: [],
});
const link = () => ({
  table: 'cart_link',
  scope: { level: 'global' },
  columns: [
    { name: 'id', type: 'varchar', nullable: false },
    { name: 'tokenHash', type: 'varchar', nullable: false },
  ],
  primary: ['id'],
  indexes: [],
  references: [{
    name: 'fk_cart_link_token', columns: ['tokenHash'], target: 'commerce_cart',
    targetColumns: ['tokenHash'], onDelete: 'CASCADE', onUpdate: 'NO ACTION',
  }],
});

test('refuses a partial unique index as a foreign-key target', () => {
  // The declaration the host writes at
  // plugins/cart/src/lib/database/migrations/1791000000660-AddCartTokenHashColumn.ts:88, and the reference
  // the kit used to accept for it. SQLite answers `foreign key mismatch` for exactly that schema.
  expect(() => defineEntityCatalog([cart(), link()])).toThrow(/non-unique reference target fk_cart_link_token/);
  const covering = cart();
  delete covering.indexes[0].where;
  expect(defineEntityCatalog([covering, link()]).map(table => table.table)).toEqual(['commerce_cart', 'cart_link']);
});
