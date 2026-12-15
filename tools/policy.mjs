// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
import { globSync } from 'node:fs';
import { isAbsolute, relative, resolve, dirname } from 'node:path';
import { packages, read } from './workspace.mjs';
import { auditGraph, auditImports } from './check-imports.mjs';
import { checkPackage, layerOf } from './check-package.mjs';

const all = packages();
const layers = new Map(all.map(pkg => [pkg.name, layerOf(pkg)]));
const graph = new Map();
const errors = [];
for (const pkg of all) {
  const layer = layerOf(pkg);
  if (!['kit', 'module'].includes(layer)) errors.push('Wrong repository for ' + pkg.name);
  const external = [];
  const src = resolve(pkg.dir, 'src');
  for (const file of globSync('**/*.ts', { cwd: src })) {
    const path = resolve(src, file);
    const source = read(path);
    const { imports, errors: issues } = auditImports(source, path);
    errors.push(...issues);
    if (!source.startsWith('// SPDX-License-Identifier: Apache-2.0')) errors.push('Missing SPDX header ' + path);
    for (const spec of imports) {
      if (spec.startsWith('.')) {
        const target = relative(src, resolve(dirname(path), spec));
        if (target.startsWith('..') || isAbsolute(target)) errors.push('Import leaves package source ' + path + ' ' + spec);
      } else external.push(spec);
    }
  }
  errors.push(...checkPackage(pkg, external, layers));
  graph.set(pkg.name, new Set(Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies, ...pkg.peerDependencies })));
}
errors.push(...auditGraph(graph));
if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
}
