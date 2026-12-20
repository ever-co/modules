// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const {
  buildModuleRegistry, defineModuleManifest, ModuleRegistryModule, MODULE_REGISTRY,
} = require('../dist/index.cjs');

const manifest = (namespace, requires = []) => ({
  namespace, entities: [namespace + '_row'], requires, migrations: [],
  permissions: [namespace + '.read'], features: [], schema: '',
});
// A migration claims the table its own module declares, plus the rows it may mutate.
const migration = (owner, timestamp) => ({
  owner, id: owner + timestamp, timestamp, checksum: 'a'.repeat(64),
  tables: [owner + '_row'], budget: 5000,
});

test('registration order is stable across permutations, diamonds and unrelated modules', () => {
  const inputs = [
    manifest('shop', ['stock', 'cart']), manifest('stock', ['catalog']),
    manifest('tax'), manifest('cart', ['catalog']), manifest('catalog'),
  ];
  for (const list of [inputs, [...inputs].reverse(), [...inputs.slice(1), inputs[0]]]) {
    const registry = buildModuleRegistry(list);
    expect(registry.modules.map(m => m.namespace)).toEqual(['catalog', 'cart', 'stock', 'shop', 'tax']);
  }
  expect(buildModuleRegistry([])).toEqual({ modules: [], migrations: [] });
});

test('migration history stays globally chronological as modules evolve', () => {
  const base = manifest('catalog');
  const extra = manifest('stock', ['catalog']);
  base.migrations.push(migration('catalog', 3), migration('catalog', 1));
  extra.migrations.push(migration('stock', 2));
  const result = buildModuleRegistry([extra, base]);
  expect(result.migrations.map(m => m.timestamp)).toEqual([1, 2, 3]);
  expect(base.migrations[0].timestamp).toBe(3);
  expect(result.modules[0].migrations.map(m => m.timestamp)).toEqual([1, 3]);
});

test.each([
  [[manifest('a', ['missing'])], /missing/i],
  [[manifest('a', ['b']), manifest('b', ['a'])], /cycle/i],
  [[manifest('a', ['a'])], /itself/],
  [[manifest('a'), manifest('a')], /duplicate module/i],
  [[manifest('a'), { ...manifest('b'), entities: ['A_ROW'] }], /duplicate entity/i],
  [[{ ...manifest('a'), entities: ['item', 'ITEM'] }], /duplicate entity/i],
  [[{ ...manifest('a'), requires: ['b', 'b'] }], /duplicate/i],
  [[{ ...manifest('a'), permissions: ['b.read'] }], /access key/i],
  [[{ ...manifest('a'), features: ['a.read'] }], /duplicate/i],
  [[{ ...manifest('a'), migrations: [migration('b', 1)] }], /owner/i],
  [[{ ...manifest('a'), migrations: [migration('a', 1)] },
    { ...manifest('b'), migrations: [{ ...migration('b', 2), id: 'a1' }] }], /duplicate migration/i],
])('refuses invalid module sets %#', (inputs, reason) => {
  expect(() => buildModuleRegistry(inputs)).toThrow(reason);
});

test.each([
  { schema: null }, { namespace: '' }, { requires: 'base' }, { requires: ['bad.scope'] },
  { entities: Array(1) }, { entities: [123] }, { entities: ['db.table'] }, { migrations: {} },
])('fails at the registration boundary %p', bad => {
  expect(() => defineModuleManifest({ ...manifest('a'), ...bad })).toThrow();
});

test('only registered data crosses the boundary and all nested collections are immutable', () => {
  const input = { ...manifest('stock'), internal: 'local', migrations: [migration('stock', 10)] };
  const registry = buildModuleRegistry([input]);
  input.entities.length = 0;
  input.migrations[0].timestamp = 12;
  input.permissions[0] = 'test.read';
  const module = registry.modules[0];
  expect(module.entities).toEqual(['stock_row']);
  expect(module.permissions).toEqual(['stock.read']);
  expect(registry.migrations[0].timestamp).toBe(10);
  expect(module).not.toHaveProperty('internal');
  for (const item of [registry, registry.modules, module, module.entities, module.requires, module.permissions,
    module.features, module.migrations, module.migrations[0], registry.migrations, registry.migrations[0]]) {
    expect(Object.isFrozen(item)).toBe(true);
  }
});

test('factory configuration cannot select a different injection token', async () => {
  const options = { provide: 'fake', inject: ['selections'], useFactory: async manifests => ({ manifests }) };
  const dynamic = ModuleRegistryModule.forRootAsync(options);
  options.inject.length = 0;
  expect(dynamic.providers[0].inject).toEqual(['selections']);
  expect(dynamic.providers[0].provide).toBe(MODULE_REGISTRY);
  expect((await import('../dist/index.js')).MODULE_REGISTRY).toBe(MODULE_REGISTRY);
  await expect(dynamic.providers[0].useFactory([manifest('a', ['unknown'])])).rejects.toThrow(/missing/i);
});
