// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const {
  bindScopedRepository, createScopedRepository, defaultScopeSpec, GLOBAL_WRITE_PERMISSION,
  isScopeAbsent, REASSIGN_PERMISSION, rungOfRow, rungRank, RUNGS, SCOPE_ABSENT,
} = require('../dist/index.cjs');

const user = {
  tenantId: 'north', organizationId: 'west', actor: { id: 'alice', kind: 'user' },
  permissions: [], locale: 'en', correlationId: 'request',
};
const installer = (permissions) => ({
  ...user, actor: { id: 'installer', kind: 'service' }, permissions,
});

// A rung table: the declaration names both columns and admits the rung below its own.
const rungSpec = {
  level: 'tenant', rungs: ['global', 'tenant'],
  columns: { tenant: 'tenantId', organization: 'organizationId' },
};

function adapter() {
  return {
    fields: ['id', 'qty'],
    find: jest.fn(async () => []),
    insert: jest.fn(async values => values),
    update: jest.fn(async () => 1),
    remove: jest.fn(async () => 1),
  };
}

test('the ladder is exported, weakest first, so a host can refuse a level that is not a rung', () => {
  expect(RUNGS).toEqual(['global', 'tenant', 'organization']);
  expect(rungRank('global')).toBeLessThan(rungRank('tenant'));
  expect(rungRank('tenant')).toBeLessThan(rungRank('organization'));
});

test('no spec means the declaration of today, so a two-argument call is unchanged', async () => {
  expect(defaultScopeSpec('tenant')).toEqual({ level: 'tenant', rungs: ['tenant'], columns: { tenant: 'tenantId' } });
  expect(defaultScopeSpec('organization')).toEqual({
    level: 'organization', rungs: ['organization'],
    columns: { tenant: 'tenantId', organization: 'organizationId' },
  });
  const fake = adapter();
  const repo = createScopedRepository('tenant', fake);
  await repo.find(user, [{ id: 'a', tenantId: 'north' }]);
  expect(fake.find).toHaveBeenCalledWith([{ id: 'a', tenantId: 'north' }]);
});

test('a global binding states the declared scope columns absent', async () => {
  const fake = adapter();
  const repo = bindScopedRepository('global', fake, rungSpec);
  await repo.find(user, [{ id: 'inst-1' }]);
  const [branches] = fake.find.mock.calls[0];
  expect(branches).toHaveLength(1);
  expect(branches[0].id).toBe('inst-1');
  expect(isScopeAbsent(branches[0].tenantId)).toBe(true);
  expect(isScopeAbsent(branches[0].organizationId)).toBe(true);
});

test('only the kit states an absence, never a caller', async () => {
  const fake = adapter();
  const repo = bindScopedRepository('global', fake, rungSpec);
  await expect(repo.find(user, [{ qty: SCOPE_ABSENT }])).rejects.toThrow(/Unsupported field value/);
  await expect(repo.find(user, [{ tenantId: 'north' }])).rejects.toThrow(/Conflicting scope/);
});

test('a row that carries a tenant is not the rung a global binding may read', async () => {
  const fake = adapter();
  const repo = bindScopedRepository('global', fake, rungSpec);
  fake.find.mockResolvedValueOnce([{ id: 'a', tenantId: 'north' }]);
  await expect(repo.find(user, [{ id: 'a' }])).rejects.toThrow(/outside scope/);
  fake.find.mockResolvedValueOnce([{ id: 'inst-1', tenantId: null, organizationId: null }]);
  expect(await repo.find(user, [{ id: 'inst-1' }])).toEqual([{ id: 'inst-1', tenantId: null, organizationId: null }]);
});

test('the rung of a row is read from the declared columns, and never inverted', () => {
  expect(rungOfRow({ tenantId: null }, rungSpec)).toBe('global');
  expect(rungOfRow({ tenantId: 'north' }, rungSpec)).toBe('tenant');
  expect(rungOfRow({ tenantId: 'north', organizationId: 'west' }, rungSpec)).toBe('organization');
  expect(() => rungOfRow({ tenantId: null, organizationId: 'west' }, rungSpec)).toThrow(/organization with no tenant/);
});

test('writing an installation row needs the named permission and stamps both columns null', async () => {
  const fake = adapter();
  const repo = bindScopedRepository('global', fake, rungSpec);
  // A read on the binding stays open to an ordinary user; only the write is permissioned.
  await repo.find(user, [{ id: 'inst-1' }]);
  expect(fake.find).toHaveBeenCalledTimes(1);
  await expect(repo.insert(user, { id: 'inst-1', qty: 1 })).rejects.toThrow(/installation row/);
  await expect(repo.remove(user, [{ id: 'inst-1' }])).rejects.toThrow(/installation row/);
  expect(fake.insert).not.toHaveBeenCalled();
  expect(fake.remove).not.toHaveBeenCalled();
  fake.insert.mockImplementationOnce(values => ({ ...values }));
  expect(await repo.insert(installer([GLOBAL_WRITE_PERMISSION]), { id: 'inst-1', qty: 1 }))
    .toMatchObject({ id: 'inst-1', qty: 1, tenantId: null, organizationId: null });
});

test('a tenant binding on the same table stamps its own rung and nulls the weaker column', async () => {
  const fake = adapter();
  const repo = bindScopedRepository('tenant', fake, rungSpec);
  fake.insert.mockImplementationOnce(values => ({ ...values }));
  expect(await repo.insert(user, { id: 'a', qty: 1 }))
    .toMatchObject({ id: 'a', qty: 1, tenantId: 'north', organizationId: null });
});

test('a declared scope column is never a writable field', () => {
  const fake = adapter();
  fake.fields.push('organizationId');
  // The kit refuses a scope name among the mapped fields, so a driver can never expose one as writable.
  expect(() => bindScopedRepository('tenant', fake, rungSpec)).toThrow(/Invalid or ambiguous mapped field/);
});

test('reassign is the only operation that moves a row, upward only, under a named permission', async () => {
  const all = { ...rungSpec, rungs: ['global', 'tenant', 'organization'] };
  const fake = adapter();
  const repo = bindScopedRepository('global', fake, all);
  await expect(repo.reassign(user, [{ id: 'inst-1' }], 'tenant', REASSIGN_PERMISSION))
    .rejects.toThrow(/service or system actor/);
  await expect(repo.reassign(installer([]), [{ id: 'inst-1' }], 'tenant', 'other:permission'))
    .rejects.toThrow(/service or system actor/);
  await expect(repo.reassign(installer([REASSIGN_PERMISSION]), [{ id: 'inst-1' }], 'global', REASSIGN_PERMISSION))
    .rejects.toThrow(/up a declared rung/);
  // A rung the mapping did not declare is unreachable: the same adapter bound with `rungSpec` stops at 'tenant'.
  const declared = bindScopedRepository('global', fake, rungSpec);
  await expect(declared.reassign(installer([REASSIGN_PERMISSION]), [{ id: 'inst-1' }], 'organization', REASSIGN_PERMISSION))
    .rejects.toThrow(/up a declared rung/);
  expect(fake.update).not.toHaveBeenCalled();
  expect(await repo.reassign(installer([REASSIGN_PERMISSION]), [{ id: 'inst-1' }], 'tenant', REASSIGN_PERMISSION))
    .toBe(1);
  expect(fake.update.mock.calls[0][1]).toMatchObject({ tenantId: 'north', organizationId: null });
});

test('a binding cannot sit above the rung its mapping declared', () => {
  const fake = adapter();
  expect(() => bindScopedRepository('organization', fake, rungSpec)).toThrow(/not a declared rung/);
  expect(() => bindScopedRepository('tenant', fake, defaultScopeSpec('organization'))).toThrow(/not a declared rung/);
});
