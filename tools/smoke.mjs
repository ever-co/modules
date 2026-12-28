// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkDistribution } from './check-output.mjs';
import { layerOf } from './check-package.mjs';
import { packages } from './workspace.mjs';

const all = packages();
const layers = new Map(all.map(pkg => [pkg.name, layerOf(pkg)]));
for (const pkg of all) {
  const errors = checkDistribution(pkg, layers);
  assert.deepEqual(errors, [], errors.join('\n'));
}

for (const pkg of all) {
  const from = pathToFileURL(resolve(pkg.dir, 'package.json'));
  const esm = await import(new URL(pkg.exports['.'].import.default, from));
  const require = createRequire(from);
  // Named require can select the ESM file. Always load the CommonJS fallback too.
  const cjs = require(resolve(pkg.dir, pkg.exports['.'].require.default));
  const named = require(pkg.name);
  assert.ok(Object.keys(esm).length > 0, 'No public exports in ' + pkg.name);
  assert.deepEqual(Object.keys(esm).sort(), Object.keys(cjs).sort(), pkg.name);
  assert.deepEqual(Object.keys(esm).sort(), Object.keys(named).sort(), pkg.name);
  if (process.features.require_module && pkg.exports['.']['module-sync']) {
    for (const key of Object.keys(esm)) {
      assert.equal(named[key], esm[key], pkg.name + ': module-sync identity mismatch for ' + key);
    }
  }
  console.log('Loaded both entry points of', pkg.name);
}
