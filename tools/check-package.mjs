// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
import { isBuiltin } from 'node:module';
import { releases } from './release-inputs.mjs';

const externalPrimitives = new Map(releases.map(({ name, version }) => [name, version]));

const permitted = {
  primitive: ['primitive'],
  adapter: ['primitive'],
  kit: ['primitive', 'kit'],
  module: ['primitive', 'kit', 'module'],
};

export function layerOf(pkg) {
  const tags = pkg.nx?.tags?.filter(t => t.startsWith('layer:')) ?? [];
  if (tags.length !== 1 || !Object.hasOwn(permitted, tags[0].slice(6))) {
    throw new Error('Exactly one supported layer tag required for ' + pkg.name);
  }
  return tags[0].slice(6);
}

export function checkPackage(pkg, imports, known, { checkUnused = true } = {}) {
  const diagnostics = [];
  const fail = message => diagnostics.push(pkg.name + ': ' + message);
  const layer = layerOf(pkg);
  if (externalPrimitives.has(pkg.name)) fail('cannot shadow a released primitive');
  const declared = new Set(Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies, ...pkg.peerDependencies }));
  const used = new Set();
  const vendors = new Set();
  for (const spec of imports) {
    const base = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');
    if (isBuiltin(spec)) {
      if (layer === 'primitive' || layer === 'adapter') fail('forbidden built-in ' + spec);
      continue;
    }
    used.add(base);
    if (!declared.has(base)) fail('undeclared dependency ' + spec);
    if (/^@(gauzy|ever-works|ever-demand)\//.test(base)) {
      fail('product dependency ' + spec);
    } else if (externalPrimitives.has(base)) {
      if (known.has(base)) fail('workspace shadows a released primitive ' + base);
      if (spec !== base) fail('non-public subpath ' + spec);
      if (pkg.dependencies?.[base] !== externalPrimitives.get(base) ||
          Object.hasOwn(pkg.optionalDependencies ?? {}, base) || Object.hasOwn(pkg.peerDependencies ?? {}, base)) {
        fail('expected exact released dependency ' + base + '@' + externalPrimitives.get(base));
      }
    } else if (base.startsWith('@ever-co/')) {
      if (!permitted[layer].includes(known.get(base))) fail('unknown or incompatible layer ' + spec);
      if (spec !== base && !['/rest', '/graphql', '/node'].includes(spec.slice(base.length))) {
        fail('non-public subpath ' + spec);
      }
    } else if (layer === 'adapter') {
      vendors.add(base);
      if (/^(@nestjs\/|@mikro-orm\/|typeorm$|mongoose$)/.test(base)) fail('adapter framework ' + spec);
    } else if (layer === 'primitive' || !(
      base.startsWith('@nestjs/') || ['rxjs', 'reflect-metadata'].includes(base) ||
      (layer === 'kit' && pkg.name === '@ever-co/nestjs-typeorm' && spec === 'typeorm' &&
        pkg.peerDependencies?.typeorm && pkg.peerDependenciesMeta?.typeorm?.optional === true &&
        !pkg.dependencies?.typeorm && !pkg.optionalDependencies?.typeorm) ||
      (layer === 'module' && (base.startsWith('@mikro-orm/') || ['graphql', 'typeorm'].includes(base)))
    )) fail('forbidden dependency ' + spec);
  }
  if (vendors.size > 1) fail('multiple adapter vendors ' + [...vendors].join(', '));
  // This binding consumes a caller-owned manager structurally. Its optional
  // peer records the tested range without importing the driver's type graph.
  if (layer === 'kit' && pkg.name === '@ever-co/nestjs-mikro-orm') {
    const core = '@mikro-orm/core';
    if (!pkg.peerDependencies?.[core] || pkg.peerDependenciesMeta?.[core]?.optional !== true ||
        pkg.dependencies?.[core] || pkg.optionalDependencies?.[core]) {
      fail('MikroORM core must be an optional peer');
    } else used.add(core);
  }
  if (checkUnused) {
    for (const dep of declared) if (!used.has(dep)) fail('unused dependency ' + dep);
  }
  return diagnostics;
}
