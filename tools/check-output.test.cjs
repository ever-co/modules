// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
const { spawnSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

let checkOutput, checkPackage;
beforeAll(async () => {
  ({ checkOutput } = await import('./check-output.mjs'));
  ({ checkPackage } = await import('./check-package.mjs'));
});

const esm = { default: './dist/index.js', types: './dist/index.d.ts' };
const cjs = { default: './dist/index.cjs', types: './dist/index.d.cts' };
const entry = { import: esm, require: cjs };
const kit = {
  name: '@ever-co/nestjs-example', nx: { tags: ['layer:kit'] },
  exports: { '.': entry }, dependencies: { '@ever-co/nestjs-context': 'workspace:^' },
};
const layers = new Map([['@ever-co/nestjs-context', 'kit'], ['@ever-co/catalog-nestjs', 'module']]);
const files = ['index.js', 'index.cjs', 'index.d.ts', 'index.d.cts'].map(file => [file, '']);

test('type erasure does not relax the source dependency check', () => {
  expect(checkOutput(kit, layers, files)).toEqual([]);
  expect(checkPackage(kit, [], layers)).toContainEqual(expect.stringContaining('unused dependency'));
});

test.each(files.map(([file]) => file))('requires the built root file %s', file => {
  const remaining = files.filter(([name]) => name !== file);
  expect(checkOutput(kit, layers, remaining)).toContainEqual(expect.stringContaining('./dist/' + file));
});

test('checks the module-sync condition without making it mandatory', () => {
  const withSync = sync => ({ ...kit, exports: { '.': { ...entry, 'module-sync': sync } } });
  expect(checkOutput(withSync(esm), layers, files)).toEqual([]);
  expect(checkOutput(withSync(esm.default), layers, files)).toEqual([]);
  expect(checkOutput(withSync(cjs.default), layers, files)).toContainEqual(expect.stringContaining('module-sync'));
  expect(checkOutput(withSync(cjs), layers, files)).toContainEqual(expect.stringContaining('module-sync'));
  const swapped = { ...kit, exports: { '.': { import: esm, require: esm } } };
  expect(checkOutput(swapped, layers, files)).toHaveLength(2);
});

test.each([
  ['chunk.cjs', 'require("external")', 'undeclared dependency external'],
  ['chunk.mjs', 'import(path)', 'Nonliteral dependency'],
  ['chunk.js', 'import "@ever-co/catalog-nestjs"', 'incompatible layer'],
  ['types/extra.d.mts', 'export * from "@ever-co/nestjs-context/src/internal"', 'non-public subpath'],
  ['types/extra.d.ts', 'type T = import("@gauzy/contracts").T', 'product dependency'],
  ['types/extra.d.cts', 'import a = require("../../src/private")', 'outside dist'],
  ['chunks\\nested\\part.cjs', 'require("../../../private")', 'outside dist'],
])('audits nested and generated imports in %s', (file, source, issue) => {
  const errors = checkOutput(kit, layers, [...files, [file, source]]);
  expect(errors).toContainEqual(expect.stringContaining(issue));
});

test('allows references within dist and imports from declared public dependencies', () => {
  const output = [...files,
    ['types/nested.d.ts', 'export { Entity } from "../index.js"'],
    ['chunks\\part.cjs', 'require("../index.cjs")'],
    ['chunk.js', 'import "@ever-co/nestjs-context"'],
  ];
  expect(checkOutput(kit, layers, output)).toEqual([]);
});

test('smoke checks module-sync identity, the hidden fallback and nested declarations', () => {
  const root = mkdtempSync(join(tmpdir(), 'modules-smoke-'));
  const dir = join(root, 'packages', 'nestjs-example');
  mkdirSync(join(dir, 'src'), { recursive: true });
  mkdirSync(join(dir, 'dist', 'types'), { recursive: true });
  const write = (file, source) => writeFileSync(join(dir, file), source);
  const manifest = conditions => write('package.json', JSON.stringify({
    name: kit.name, version: '0.0.0', description: 'fixture', type: 'module', nx: kit.nx,
    exports: { '.': conditions },
  }));
  for (const file of ['README.md', 'CHANGELOG.md', 'src/index.ts']) write(file, '');
  write(esm.default, 'export const value = 1;');
  for (const file of [esm.types, cjs.types]) write(file, 'export declare const value: number;');
  const run = (cwd, ...args) => spawnSync(process.execPath, args, {
    cwd, encoding: 'utf8', windowsHide: true, timeout: 30000,
  });
  const smoke = () => run(root, join(__dirname, 'smoke.mjs'));
  manifest({ ...entry, 'module-sync': esm });
  write(cjs.default, 'exports.value = 2;');
  const shadowed = smoke();
  expect(shadowed.status).toBe(1);
  expect(shadowed.stderr).toContain('module-sync identity mismatch for value');
  manifest({ import: esm, 'module-sync': esm, require: cjs });
  write(cjs.default, 'throw new Error("fallback probe");');
  const named = run(dir, '-e', 'console.log(require("' + kit.name + '").value)');
  expect(named.status).toBe(0);
  expect(named.stdout.trim()).toBe('1');
  const fallback = smoke();
  expect(fallback.status).toBe(1);
  expect(fallback.stderr).toContain('fallback probe');
  write('dist/types/extra.d.ts', 'export * from "external";');
  const declaration = smoke();
  expect(declaration.status).toBe(1);
  expect(declaration.stderr).toContain('undeclared dependency external');
  expect(declaration.stderr).not.toContain('fallback probe');
}, 125000);
