// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { buildModuleRegistry } = require('../dist/index.cjs');
const { graphs, invalid, release } = require('../../../spec/registry/vectors/registration.json');

function manifest(input) {
  const entities = input.entities ?? [];
  return {
    permissions: [], features: [], entities: [], schema: '', requires: [], ...input,
    // The registration vectors carry no claim column, so a migration claims the tables the module
    // that declares it owns; a module without a declared table claims one named for itself.
    migrations: (input.migrations ?? []).map(row => ({
      ...row, checksum: '0'.repeat(64), budget: 5000,
      tables: entities.length === 0 ? [row.owner + '_' + row.id] : entities,
    })),
  };
}

test.each(graphs.map((order, mask) => [mask, order]))('dependency graph %i', (mask, order) => {
  const edges = ['ab', 'ac', 'ba', 'bc', 'ca', 'cb'];
  const inputs = ['c','b','a'].map(namespace => manifest({
    namespace,
    requires: edges.filter((edge, bit) => edge[0] === namespace && (mask & (1 << bit))).map(edge => edge[1]),
  }));
  const build = () => buildModuleRegistry(inputs);
  if (order === null) expect(build).toThrow();
  else expect(build().modules.map(m => m.namespace).join('')).toEqual(order);
});
test.each(invalid.map(inputs => [inputs]))('invalid registration %#', inputs => {
  expect(() => buildModuleRegistry(inputs.map(manifest))).toThrow();
});
test('independent migration and startup order across a shared dependency', () => {
  for (const list of [release.manifests, [...release.manifests].reverse()]) {
    const registry = buildModuleRegistry(list.map(manifest));
    expect(registry.modules.map(m => m.namespace)).toEqual(release.order);
    expect(registry.migrations.map(m => m.id)).toEqual(release.migrations);
    const shop = registry.modules.find(m => m.namespace === 'shop');
    expect(shop.migrations.map(m => m.id)).toEqual(['m2','m9']);
    expect(shop.schema).toBe('type Shop { name: String }');
    expect(shop.permissions).toEqual(['shop.read']);
    expect(shop.features).toEqual(['shop.enabled']);
  }
});
