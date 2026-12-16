// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
import { build } from 'tsdown';
import { copyFileSync } from 'node:fs';

await build({
  entry: ['src/index.ts'],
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
