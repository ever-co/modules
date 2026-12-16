// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { defineEntityMapping, defineEntityCatalog } = require('../dist/index.cjs');

const fixture = () => ({
  table: 'invoice',
  scope: { level: 'organization', tenant: 'tenantId', organization: 'organizationId' },
  columns: [
    { name: 'id', type: 'varchar', nullable: false },
    { name: 'tenantId', type: 'varchar', nullable: false },
    { name: 'organizationId', type: 'varchar', nullable: false },
    { name: 'createdAt', type: 'datetime', nullable: false, default: 'now' },
    { name: 'active', type: 'boolean', nullable: true, default: false },
    { name: 'ownerId', type: 'varchar', nullable: true },
    { name: 'amount', type: 'decimal', nullable: false, precision: 26, scale: 12 },
  ],
  primary: ['tenantId', 'organizationId', 'id'],
  indexes: [{ name: 'idx_active', columns: ['tenantId', 'active'], unique: false }],
  references: [{
    name: 'fk_owner', columns: ['tenantId', 'ownerId'], target: 'user',
    targetColumns: ['tenantId', 'id'], onDelete: 'CASCADE', onUpdate: 'NO ACTION',
  }],
});

test('copies and freezes the exact column, key and reference order', () => {
  const input = fixture();
  const mapping = defineEntityMapping(input);
  expect(mapping).toEqual(input);
  input.columns.reverse();
  input.primary.pop();
  input.references[0].targetColumns.push('revision');
  input.scope.tenant = 'other';
  expect(mapping).toEqual(fixture());
  for (const value of [mapping, mapping.primary, mapping.columns, mapping.columns[0],
    mapping.indexes, mapping.indexes[0], mapping.indexes[0].columns, mapping.references,
    mapping.references[0], mapping.references[0].columns, mapping.references[0].targetColumns, mapping.scope]) {
    expect(Object.isFrozen(value)).toBe(true);
  }
});

test.each([{ level: 'global' }, { level: 'tenant', tenant: 'tenantId' }])(
  'supports an explicit scope without an organization column', scope => {
    const input = fixture();
    input.scope = scope;
    expect(defineEntityMapping(input).scope).toEqual(scope);
  });

test.each([
  m => { m.table = 'a.b'; },
  m => { m.columns[0].name = 'constructor'; },
  m => { m.columns.push({ ...m.columns[0], name: 'ID' }); },
  m => { m.columns[0].type = 'unknown'; },
  m => { m.columns[0].nullable = 1; },
  m => { m.columns[0].default = 'now'; },
  m => { m.columns[0].defaultSql = 'raw'; },
  m => { m.columns[3].default = 'unknown'; },
  m => { m.columns[4].default = 1; },
  m => { m.columns[6].scale = 27; },
  m => { m.columns[6].precision = -1; },
  m => { m.columns[6].scale = 0.5; },
  m => { m.columns[0].nullable = true; },
  m => { m.primary = []; },
  m => { m.primary.push('id'); },
  m => { m.primary.push('missing'); },
  m => { m.indexes[0].columns = ['active', 'active']; },
  m => { m.indexes[0].unique = 'yes'; },
  m => { m.indexes[0].where = 'active'; },
  m => { m.references[0].name = 'IDX_ACTIVE'; },
  m => { m.references[0].targetColumns.pop(); },
  m => { m.references[0].onDelete = 'SET NULL'; },
  m => { m.references[0].onUpdate = 'INVALID'; },
  m => { m.references[0].columns[0] = 'missing'; },
  m => { m.references[0].target = 'other.schema'; },
  m => { m.references[0].targetColumns[0] = 'id'; },
  m => { m.scope.organization = 'tenantId'; },
  m => { m.scope.level = 'other'; },
  m => { m.scope.tenant = 'missing'; },
  m => { m.scope.organization = 'ownerId'; },
  m => { delete m.scope.organization; },
  m => { delete m.scope; },
  m => { m.columns.length++; },
  m => { m.indexes = null; },
])('rejects invalid or unsupported metadata %#', edit => {
  const input = fixture();
  edit(input);
  expect(() => defineEntityMapping(input)).toThrow(TypeError);
});

const owner = () => ({
  table: 'user',
  scope: { level: 'tenant', tenant: 'tenantId' },
  columns: [
    { name: 'id', type: 'varchar', nullable: false },
    { name: 'tenantId', type: 'varchar', nullable: false },
  ],
  primary: ['tenantId', 'id'], indexes: [], references: [],
});

test('resolves declared targets in any registration order without losing named keys', () => {
  const child = fixture();
  const parent = owner();
  const result = defineEntityCatalog([child, parent]);
  expect(Object.isFrozen(result)).toBe(true);
  expect(result).toEqual([child, parent]);
  parent.primary = ['id'];
  parent.indexes.push({ name: 'uq_tenant_id', unique: true, columns: ['tenantId', 'id'] });
  expect(defineEntityCatalog([parent, child])).toEqual([parent, child]);
  parent.indexes[0].unique = false;
  expect(() => defineEntityCatalog([parent, child])).toThrow(/non-unique/);
});

test('rejects missing tables, case collisions, key order changes and incompatible fields', () => {
  expect(() => defineEntityCatalog([fixture()])).toThrow(/missing reference/);
  expect(() => defineEntityCatalog([owner(), { ...owner(), table: 'User' }])).toThrow(/duplicate/);
  const target = owner();
  target.primary.reverse();
  expect(() => defineEntityCatalog([fixture(), target])).toThrow(/non-unique/);
  target.primary.reverse();
  target.columns[0].length = 12;
  expect(() => defineEntityCatalog([fixture(), target])).toThrow(/incompatible/);
  target.columns[0] = { name: 'id', type: 'integer', nullable: false };
  expect(() => defineEntityCatalog([fixture(), target])).toThrow(/incompatible/);
});

test('retains self references and nullable actions', () => {
  const tree = owner();
  tree.columns.push({ name: 'parentId', type: 'varchar', nullable: true });
  tree.primary = ['id'];
  tree.references.push({
    name: 'fk_parent', columns: ['parentId'], target: 'user', targetColumns: ['id'],
    onDelete: 'SET NULL', onUpdate: 'RESTRICT',
  });
  expect(defineEntityCatalog([tree])).toEqual([tree]);
  tree.references[0].targetColumns = ['absent'];
  expect(() => defineEntityMapping(tree)).toThrow(/unknown column/);
});

test('does not execute accessor fields when validating options', () => {
  const mapping = fixture();
  const getter = jest.fn();
  Object.defineProperty(mapping.columns[0], 'length', { get: getter, enumerable: true });
  expect(() => defineEntityMapping(mapping)).toThrow(TypeError);
  expect(getter).not.toHaveBeenCalled();
});

test('rejects collisions in a shared table and index namespace', () => {
  const parent = owner();
  parent.indexes.push({ name: 'IDX_ACTIVE', columns: ['id'], unique: true });
  expect(() => defineEntityCatalog([parent, fixture()])).toThrow(/duplicate/);
  parent.indexes[0].name = 'invoice';
  expect(() => defineEntityCatalog([parent, fixture()])).toThrow(/duplicate/);
});

test('rejects array accessors without calling them', () => {
  const getter = jest.fn();
  const entity = fixture();
  Object.defineProperty(entity.primary, '0', { get: getter });
  expect(() => defineEntityMapping(entity)).toThrow(TypeError);
  expect(getter).not.toHaveBeenCalled();
});
