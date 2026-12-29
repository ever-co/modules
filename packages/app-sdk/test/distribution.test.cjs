// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
const { readFileSync } = require('node:fs');
const { join, dirname } = require('node:path');
const manifest = require('../package.json');

test('the worker bundle uses only the identity primitive and fits the runtime budget', () => {
  const pkg = JSON.parse(
    readFileSync(join(dirname(require.resolve('@ever-co/app-token')), '../package.json'), 'utf8'),
  );
  expect(manifest.license).toBe('Apache-2.0');
  expect(pkg.license).toBe('Apache-2.0');
  expect(manifest.dependencies).toEqual({ '@ever-co/app-token': pkg.version });
  expect(pkg.dependencies ?? {}).toEqual({});
  const sdk = readFileSync(join(__dirname, '../dist/index.js'));
  const verifier = readFileSync(require.resolve('@ever-co/app-token'));
  expect(sdk.length + verifier.length).toBeLessThan(30_000);
});
