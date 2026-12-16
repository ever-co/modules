// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { defineAccessManifest, isAllowed } = require('../dist/index.cjs');
const { registration, checks } = require('../../../spec/access/vectors/access.json');
const manifest = defineAccessManifest({
  namespace: 'cart', permissions: ['cart.read', 'cart.write'], features: ['cart.enabled', 'cart.beta'],
});
const context = {
  tenantId: 'north', organizationId: 'west', actor: { id: 'worker', kind: 'system' },
  permissions: [], locale: 'en', correlationId: 'probe',
};

test.each(registration)('shared registration %#', ({ valid, ...entry }) => {
  if (valid) expect(defineAccessManifest(entry)).toEqual(entry);
  else expect(() => defineAccessManifest(entry)).toThrow();
});

test.each(checks)('shared decision %#', async ({ allOf, features, missing, failAt, failure, allowed, visited }) => {
  const calls = [];
  const check = kind => async (scope, key) => {
    calls.push({ kind, key, scope });
    if (key !== failAt) return true;
    if (failure === 'error') throw Error('provider failed');
    return false;
  };
  const host = { checkPermission: check('permissions'), checkFeature: check('features') };
  expect(await isAllowed(manifest, missing ? undefined : context, { allOf, features }, host)).toBe(allowed);
  expect(calls.map(call => call.key)).toEqual(visited);
  for (const { kind, key, scope } of calls) {
    expect(manifest[kind]).toContain(key);
    expect(scope).toEqual(context);
    expect(scope).toBe(calls[0].scope);
  }
});
