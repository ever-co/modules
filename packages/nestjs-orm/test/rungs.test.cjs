// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { createOrmHost, defineEntityCatalog, defineEntityMapping, scopeSpec } = require('../dist/index.cjs');

const install = (columns, scope) => ({
  table: 'install', scope, columns, primary: ['id'], indexes: [], references: [],
});
const rungScope = { level: 'tenant', tenant: 'tenantId', rungs: ['global', 'tenant'] };
const nullableScope = [
  { name: 'tenantId', type: 'varchar', nullable: true },
  { name: 'id', type: 'varchar', nullable: false },
  { name: 'qty', type: 'integer', nullable: false },
];
const strictScope = [
  { name: 'tenantId', type: 'varchar', nullable: false },
  { name: 'id', type: 'varchar', nullable: false },
  { name: 'qty', type: 'integer', nullable: false },
];

const mapping = input => () => defineEntityMapping(input);

test('a rung declaration reports its rungs and the columns it names', () => {
  const declared = defineEntityMapping(install(nullableScope, rungScope));
  expect(scopeSpec(declared.scope)).toEqual({
    level: 'tenant', rungs: ['global', 'tenant'], columns: { tenant: 'tenantId' },
  });
  // Absent `rungs` is today's declaration: the table's own level only, unchanged.
  expect(scopeSpec(defineEntityMapping(install(strictScope, { level: 'tenant', tenant: 'tenantId' })).scope))
    .toEqual({ level: 'tenant', rungs: ['tenant'], columns: { tenant: 'tenantId' } });
  expect(scopeSpec({ level: 'global' })).toEqual({ level: 'global', rungs: ['global'], columns: {} });
});

test('a scope column is null exactly when a rung below the level it identifies is declared', () => {
  expect(defineEntityMapping(install(nullableScope, rungScope)).table).toBe('install');
  // Today's tables keep today's refusal.
  expect(mapping(install(nullableScope, { level: 'tenant', tenant: 'tenantId' }))).toThrow(/nullable scope/);
  // A declared rung makes the column nullable: a rung table with a NOT NULL tenant column could not hold one.
  expect(mapping(install(strictScope, rungScope))).toThrow(/nullable scope/);
  const organization = {
    level: 'organization', tenant: 'tenantId', organization: 'organizationId', rungs: ['tenant', 'organization'],
  };
  expect(mapping(install([
    { name: 'tenantId', type: 'varchar', nullable: true },
    { name: 'organizationId', type: 'varchar', nullable: true },
    { name: 'id', type: 'varchar', nullable: false },
  ], organization))).toThrow(/nullable scope/);   // the tenant rung needs a null organization column
  expect(defineEntityMapping(install([
    { name: 'tenantId', type: 'varchar', nullable: true },
    { name: 'organizationId', type: 'varchar', nullable: true },
    { name: 'id', type: 'varchar', nullable: false },
  ], { ...organization, rungs: ['global', 'tenant', 'organization'] })).scope.rungs)
    .toEqual(['global', 'tenant', 'organization']);
});

test.each([
  [['global', 'tenant', 'organization'], /rung above the table level/],
  [['global'], /missing declared scope level/],
  [['global', 'global'], /duplicate scope rung/],
  [['global', 'planet'], /unknown scope rung/],
])('refuses the rung list %j', (rungs, expected) => {
  expect(mapping(install(nullableScope, { ...rungScope, rungs }))).toThrow(expected);
});

test('a rung gap is refused, so a declaration cannot skip the rung it stands on', () => {
  expect(mapping(install([
    { name: 'tenantId', type: 'varchar', nullable: true },
    { name: 'organizationId', type: 'varchar', nullable: true },
    { name: 'id', type: 'varchar', nullable: false },
  ], { level: 'organization', tenant: 'tenantId', organization: 'organizationId', rungs: ['global', 'organization'] })))
    .toThrow(/rung gap/);
});

test('a driver-side cascade cannot choose a rung by nulling a scope column', () => {
  const order = references => ({
    table: 'order', scope: { level: 'tenant', tenant: 'tenantId', rungs: ['global', 'tenant'] }, primary: ['id'],
    indexes: [], references,
    columns: [{ name: 'tenantId', type: 'varchar', nullable: true },
      { name: 'stockId', type: 'varchar', nullable: true },
      { name: 'id', type: 'varchar', nullable: false }],
  });
  const stock = { name: 'stock', type: 'varchar', nullable: true };
  expect(mapping(order([
    { name: 'order_stock', columns: ['stockId'], target: 'stock', targetColumns: ['id'], onDelete: 'SET NULL', onUpdate: 'CASCADE' },
    { name: 'order_tenant', columns: ['tenantId'], target: 'tenant', targetColumns: ['id'], onDelete: 'SET NULL', onUpdate: 'CASCADE' },
  ]))).toThrow(/SET NULL on a scope column/);
  // The same mapping without the scope-column reference is accepted, so nothing the kit took before is refused.
  expect(defineEntityMapping(order([
    { name: 'order_stock', columns: ['stockId'], target: 'stock', targetColumns: ['id'], onDelete: 'SET NULL', onUpdate: 'CASCADE' },
  ])).references[0].onDelete).toBe('SET NULL');
  // RESTRICT and CASCADE on a scope column stay allowed: only a nulling action is a rung change.
  expect(defineEntityMapping(order([
    { name: 'order_tenant', columns: ['tenantId'], target: 'tenant', targetColumns: ['id'], onDelete: 'CASCADE', onUpdate: 'CASCADE' },
  ])).references[0].onDelete).toBe('CASCADE');
});

test('a unique index over a nullable scope column is not a foreign-key target', () => {
  const target = defineEntityMapping({
    table: 'member', scope: { level: 'organization', tenant: 'tenantId', organization: 'organizationId' },
    columns: [
      { name: 'tenantId', type: 'varchar', nullable: false },
      { name: 'organizationId', type: 'varchar', nullable: false },
      { name: 'id', type: 'varchar', nullable: false },
      { name: 'role', type: 'varchar', nullable: false },
    ],
    primary: ['tenantId', 'organizationId', 'id'],
    indexes: [{ name: 'member_role', columns: ['tenantId', 'organizationId', 'role'], unique: true }],
    references: [],
  });
  expect(defineEntityCatalog([target, {
    table: 'grant', scope: { level: 'organization', tenant: 'tenantId', organization: 'organizationId' },
    columns: [
      { name: 'tenantId', type: 'varchar', nullable: false },
      { name: 'organizationId', type: 'varchar', nullable: false },
      { name: 'memberRole', type: 'varchar', nullable: false },
      { name: 'id', type: 'varchar', nullable: false },
    ],
    primary: ['tenantId', 'organizationId', 'id'], indexes: [],
    references: [{
      name: 'grant_member', columns: ['tenantId', 'organizationId', 'memberRole'],
      target: 'member', targetColumns: ['tenantId', 'organizationId', 'role'],
      onDelete: 'RESTRICT', onUpdate: 'CASCADE',
    }],
  }]).length).toBe(2);   // non-nullable today: accepted through the unique index, exactly as before
  // The same target, but its organization rung is nullable: the column is still in the unique index,
  // and a nullable rung cannot be the column another table's foreign key lands on.
  const rungTarget = { ...target, primary: ['id'],
    scope: { ...target.scope, rungs: ['tenant', 'organization'] },
    columns: target.columns.map(c => c.name === 'organizationId' ? { ...c, nullable: true } : c) };
  expect(() => defineEntityCatalog([rungTarget, {
    table: 'grant', scope: { level: 'organization', tenant: 'tenantId', organization: 'organizationId' },
    columns: [
      { name: 'tenantId', type: 'varchar', nullable: false },
      { name: 'organizationId', type: 'varchar', nullable: false },
      { name: 'memberRole', type: 'varchar', nullable: false },
      { name: 'id', type: 'varchar', nullable: false },
    ],
    primary: ['tenantId', 'organizationId', 'id'], indexes: [],
    references: [{
      name: 'grant_member', columns: ['tenantId', 'organizationId', 'memberRole'],
      target: 'member', targetColumns: ['tenantId', 'organizationId', 'role'],
      onDelete: 'RESTRICT', onUpdate: 'CASCADE',
    }],
  }])).toThrow(/nullable reference target/);
});

const factory = () => ({
  fields: ['id', 'qty'],
  find: async () => [],
  insert: async values => ({ tenantId: null, ...values }),
  update: async () => 1,
  remove: async () => 1,
});

test('document columns take the names the host already writes', () => {
  for (const type of ['jsonb', 'json', 'simple-json', 'text']) {
    expect(defineEntityMapping({
      table: 'document', scope: { level: 'global' }, primary: ['id'], indexes: [], references: [],
      columns: [{ name: 'id', type: 'varchar', nullable: false }, { name: 'body', type, nullable: true }],
    }).columns[1].type).toBe(type);
  }
  expect(mapping({
    table: 'document', scope: { level: 'global' }, primary: ['id'], indexes: [], references: [],
    columns: [{ name: 'id', type: 'varchar', nullable: false }, { name: 'body', type: 'jsonb', nullable: true, default: {} }],
  })).toThrow(/Invalid mapping unsupported field/);   // no `default` on a document column: the kit spells none
  expect(mapping({
    table: 'document', scope: { level: 'global' }, primary: ['id'], indexes: [], references: [],
    columns: [{ name: 'id', type: 'varchar', nullable: false }, { name: 'body', type: 'jsonc', nullable: true }],
  })).toThrow(/Unsupported storage type/);
});
