// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { packages } from './workspace.mjs';

for (const pkg of packages()) {
  const from = pathToFileURL(resolve(pkg.dir, 'package.json'));
  const esm = await import(new URL(pkg.exports['.'].import.default, from));
  const cjs = createRequire(from)(pkg.name);
  assert.ok(Object.keys(esm).length > 0, 'No public exports in ' + pkg.name);
  assert.deepEqual(Object.keys(esm).sort(), Object.keys(cjs).sort(), pkg.name);
  console.log('Loaded both entry points of', pkg.name);
}
