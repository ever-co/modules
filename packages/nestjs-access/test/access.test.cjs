// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
const { defineAccessManifest, registerAccessManifests, isAllowed } = require('../dist/index.cjs');

describe('defineAccessManifest', () => {
  it('creates valid manifest', () => {
    const m = defineAccessManifest({
      namespace: 'app',
      permissions: ['app.read', 'app.write'],
      features: ['app.dark-mode'],
    });
    expect(m.namespace).toBe('app');
    expect(m.permissions).toEqual(['app.read', 'app.write']);
    expect(m.features).toEqual(['app.dark-mode']);
  });

  it('rejects invalid namespace', () => {
    expect(() => defineAccessManifest({ namespace: 'App', permissions: [], features: [] })).toThrow();
  });

  it('rejects invalid key format', () => {
    expect(() => defineAccessManifest({ namespace: 'app', permissions: ['app'], features: [] })).toThrow();
  });

  it('rejects key not starting with namespace', () => {
    expect(() => defineAccessManifest({ namespace: 'app', permissions: ['other.read'], features: [] })).toThrow();
  });

  it('rejects duplicate keys in permissions', () => {
    expect(() => defineAccessManifest({ namespace: 'app', permissions: ['app.read', 'app.read'], features: [] })).toThrow();
  });

  it('rejects duplicate keys across permissions and features', () => {
    expect(() => defineAccessManifest({ namespace: 'app', permissions: ['app.read'], features: ['app.read'] })).toThrow();
  });

  it('freezes arrays', () => {
    const m = defineAccessManifest({ namespace: 'app', permissions: ['app.read'], features: [] });
    expect(() => m.permissions.push('app.write')).toThrow();
  });
});


const declaration = {
  namespace: 'cart', permissions: ['cart.read', 'cart.write'], features: ['cart.active'],
};
const manifest = defineAccessManifest(declaration);
const required = { allOf: ['cart.read', 'cart.write'], features: ['cart.active'] };
const context = {
  tenantId: 'north', organizationId: 'warehouse', actor: { id: 'manager', kind: 'user' },
  permissions: ['cart.read', 'cart.write'], locale: 'en', correlationId: 'request',
};
const allow = () => ({
  checkPermission: jest.fn().mockResolvedValue(true),
  checkFeature: jest.fn().mockResolvedValue(true),
});

test.each(['Cart.read', 'cart..read', 'cart.*', 'cart.read.', 'cart.-sell', 'cart.x--y',
  'cart.read\n', 'cart.2', '', 1, null, {}, undefined])('invalid key %j fails registration', key => {
  expect(() => defineAccessManifest({ ...declaration, permissions: [key] })).toThrow();
});

test('registration snapshots declarations and rejects duplicate ownership', () => {
  const draft = { ...declaration, permissions: ['cart.read'] };
  const registry = registerAccessManifests([draft]);
  draft.permissions[0] = 'cart.change';
  expect(registry[0].permissions).toEqual(['cart.read']);
  expect(Object.isFrozen(registry)).toBe(true);
  expect(Object.isFrozen(registry[0])).toBe(true);
  expect(Object.isFrozen(registry[0].features)).toBe(true);
  expect(() => registerAccessManifests([manifest, draft])).toThrow('Duplicate namespace');
});

test.each([
  { allOf: [], features: [] },
  { allOf: [], features: ['cart.active'] },
  { allOf: ['cart.active'], features: [] },
  { allOf: ['cart.read'], features: ['cart.write'] },
  { allOf: ['cart.read', 'cart.delete'], features: [] },
  { allOf: ['cart.read'], features: ['cart.missing'] },
  { allOf: 'cart.read', features: [] },
  { allOf: ['cart.read'] },
  null,
])('rejects invalid requirements before calling any provider %j', async requirements => {
  const policy = allow();
  expect(await isAllowed(manifest, context, requirements, policy)).toBe(false);
  expect(policy.checkPermission).not.toHaveBeenCalled();
  expect(policy.checkFeature).not.toHaveBeenCalled();
});

test('every access check uses the same immutable authenticated scope', async () => {
  const policy = allow();
  expect(await isAllowed(manifest, context, required, policy)).toBe(true);
  const scope = policy.checkPermission.mock.calls[0][0];
  expect(scope).toEqual(context);
  expect(Object.isFrozen(scope.actor)).toBe(true);
  expect(policy.checkPermission.mock.calls).toEqual([[scope, 'cart.read'], [scope, 'cart.write']]);
  expect(policy.checkFeature.mock.calls).toEqual([[scope, 'cart.active']]);
  expect(policy.checkFeature.mock.calls[0][0]).toBe(scope);
});

for (const method of ['checkPermission', 'checkFeature']) {
  test.each([false, 'true', 1, {}, null, undefined])('only literal true grants access for ' + method + ' %j', async result => {
    const policy = allow();
    policy[method].mockResolvedValue(result);
    expect(await isAllowed(manifest, context, required, policy)).toBe(false);
  });
  test(method + ' unavailable denies access', async () => {
    const policy = allow();
    policy[method].mockRejectedValue(new Error('unavailable'));
    expect(await isAllowed(manifest, context, required, policy)).toBe(false);
  });
}

test('removing a pending check or changing tenant during the first await never widens access', async () => {
  const request = structuredClone(context);
  const rules = structuredClone(required);
  const policy = allow();
  policy.checkPermission.mockImplementationOnce(async () => {
    rules.allOf.pop();
    rules.features.pop();
    request.tenantId = 'south';
    request.actor.id = 'someone-else';
    return true;
  });
  policy.checkFeature.mockImplementation(async scope => scope.tenantId === 'south');
  expect(await isAllowed(manifest, request, rules, policy)).toBe(false);
  expect(policy.checkPermission.mock.calls[1]).toEqual([context, 'cart.write']);
  expect(policy.checkFeature.mock.calls[0]).toEqual([context, 'cart.active']);
});

test('malformed context or manifest is denied before policy evaluation', async () => {
  const policy = allow();
  expect(await isAllowed(manifest, { ...context, tenantId: '' }, required, policy)).toBe(false);
  expect(await isAllowed({ ...declaration, features: ['cart.read'] }, context, required, policy)).toBe(false);
  expect(policy.checkPermission).not.toHaveBeenCalled();
});

test('membership controls each tenant even when the actor has global permissions', async () => {
  const policy = allow();
  policy.checkPermission.mockImplementation(async scope => scope.tenantId === 'north');
  const decisions = await Promise.all(['north', 'south'].map(tenantId =>
    isAllowed(manifest, { ...context, tenantId }, required, policy)));
  expect(decisions).toEqual([true, false]);
});
