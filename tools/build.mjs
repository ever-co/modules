// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
import { build } from 'tsdown';
import { copyFileSync, readFileSync } from 'node:fs';

const entries = ['src/index.ts'];
const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
if (Object.hasOwn(manifest.exports, './testing')) entries.push('src/testing.ts');

await build({
  entry: entries,
  format: ['esm', 'cjs'],
  platform: 'neutral',
  deps: { neverBundle: [/^node:/] },
  target: 'es2023',
  dts: true,
  clean: true,
  config: false,
  fixedExtension: false,
});
for (const file of ['LICENSE', 'NOTICE']) copyFileSync('../../' + file, 'dist/' + file);
