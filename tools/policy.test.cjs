// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
let auditImports, auditGraph, checkPackage;
beforeAll(async () => {
  ({ auditImports, auditGraph } = await import('./check-imports.mjs'));
  ({ checkPackage } = await import('./check-package.mjs'));
});

test('rejects undeclared imports, product namespaces, deep links, and unused dependencies', () => {
  const pkg = { name: '@ever-co/checkout', nx: { tags: ['layer:primitive'] },
    dependencies: { '@ever-co/example': '0.1.0', 'typeorm': '1' } };
  const known = new Map([['@ever-co/example', 'primitive'], ['@ever-co/nestjs-context', 'kit']]);
  const errors = checkPackage(pkg, ['@ever-co/example/src/money', 'node:fs/promises', '@gauzy/core', '@ever-co/nestjs-context'], known);
  for (const spec of ['@ever-co/example/src/money', 'node:fs', '@gauzy/core', 'typeorm', '@ever-co/nestjs-context']) {
    expect(errors.some(e => e.includes(spec))).toBe(true);
  }
  expect(checkPackage({ ...pkg, dependencies: { '@ever-co/example': '0.1.0' } }, ['@ever-co/example'], known)).toEqual([]);
});

test('only the TypeORM kit binding may use its optional top-level peer', () => {
  const pkg = {
    name: '@ever-co/nestjs-typeorm', nx: { tags: ['layer:kit'] },
    peerDependencies: { typeorm: '^1.1.2' }, peerDependenciesMeta: { typeorm: { optional: true } },
  };
  const errors = (overrides, spec = 'typeorm') => checkPackage({ ...pkg, ...overrides }, [spec], new Map());
  expect(errors({})).toEqual([]);
  expect(errors({ name: '@ever-co/nestjs-orm' })).toContainEqual(expect.stringContaining('forbidden'));
  expect(errors({ dependencies: { typeorm: '1' } })).toContainEqual(expect.stringContaining('forbidden'));
  expect(errors({ peerDependenciesMeta: {} })).toContainEqual(expect.stringContaining('forbidden'));
  expect(errors({}, 'typeorm/driver/mysql')).toContainEqual(expect.stringContaining('forbidden'));
  expect(errors({}, '@mikro-orm/core')).toContainEqual(expect.stringContaining('forbidden'));
});

test('only the structural MikroORM binding can declare core without a direct import', () => {
  const pkg = {
    name: '@ever-co/nestjs-mikro-orm', nx: { tags: ['layer:kit'] },
    peerDependencies: { '@mikro-orm/core': '^7.2.14' }, peerDependenciesMeta: { '@mikro-orm/core': { optional: true } },
  };
  const errors = (overrides, imports = []) => checkPackage({ ...pkg, ...overrides }, imports, new Map());
  expect(errors({})).toEqual([]);
  expect(errors({ name: '@ever-co/nestjs-orm' })).toContainEqual(expect.stringContaining('unused'));
  expect(errors({ dependencies: { '@mikro-orm/core': '7' } })).toContainEqual(expect.stringContaining('optional peer'));
  expect(errors({ peerDependenciesMeta: {} })).toContainEqual(expect.stringContaining('optional peer'));
  expect(errors({}, ['@mikro-orm/core'])).toContainEqual(expect.stringContaining('forbidden'));
  expect(errors({}, ['@mikro-orm/sqlite'])).toContainEqual(expect.stringContaining('forbidden'));
});

describe('auditImports', () => {
  test('import declarations in occurrence order', () => {
    const source = `
      import a from 'a';
      import b from 'b';
      import c from 'c';
    `;
    const result = auditImports(source, 'test.ts');
    expect(result.imports).toEqual(['a', 'b', 'c']);
    expect(result.errors).toEqual([]);
  });

  test('import type', () => {
    const source = `
      import type { Foo } from 'foo';
      import Bar from 'bar';
    `;
    const result = auditImports(source, 'test.ts');
    expect(result.imports).toEqual(['foo', 'bar']);
    expect(result.errors).toEqual([]);
  });

  test('re-export', () => {
    const source = `
      export * from 'reexport';
      export { x } from 'named';
    `;
    const result = auditImports(source, 'test.ts');
    expect(result.imports).toEqual(['reexport', 'named']);
    expect(result.errors).toEqual([]);
  });

  test('import-equals external', () => {
    const source = `
      import fs = require('fs');
    `;
    const result = auditImports(source, 'test.ts');
    expect(result.imports).toEqual(['fs']);
    expect(result.errors).toEqual([]);
  });

  test('literal require()', () => {
    const source = `
      const x = require('literal-require');
    `;
    const result = auditImports(source, 'test.ts');
    expect(result.imports).toEqual(['literal-require']);
    expect(result.errors).toEqual([]);
  });

  test('literal dynamic import()', () => {
    const source = `
      await import('dynamic-import');
    `;
    const result = auditImports(source, 'test.ts');
    expect(result.imports).toEqual(['dynamic-import']);
    expect(result.errors).toEqual([]);
  });

  test('literal type X = import(...)', () => {
    const source = `
      type Thing = import('type-import').Thing;
    `;
    const result = auditImports(source, 'test.ts');
    expect(result.imports).toEqual(['type-import']);
    expect(result.errors).toEqual([]);
  });

  test('import with options', () => {
    const source = `
      import('with-options', { assert: { type: 'json' } });
    `;
    const result = auditImports(source, 'test.ts');
    expect(result.imports).toEqual(['with-options']);
    expect(result.errors).toEqual([]);
  });

  test('rejecting computed import', () => {
    const source = `
      await import(computedVar);
    `;
    const result = auditImports(source, 'test.ts');
    expect(result.imports).toEqual([]);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  test('rejecting computed require', () => {
    const source = `
      const x = require(computedVar);
    `;
    const result = auditImports(source, 'test.ts');
    expect(result.imports).toEqual([]);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  test('ignoring comments', () => {
    const source = `
      // import fake from 'commented';
      /* import another from 'block-comment'; */
      import real from 'real';
    `;
    const result = auditImports(source, 'test.ts');
    expect(result.imports).toEqual(['real']);
    expect(result.errors).toEqual([]);
  });

  test('ignoring strings', () => {
    const source = `
      const str = "import fake from 'string';";
      import real from 'real';
    `;
    const result = auditImports(source, 'test.ts');
    expect(result.imports).toEqual(['real']);
    expect(result.errors).toEqual([]);
  });

  test('occurrence order across mixed forms', () => {
    const source = `
      import a from 'a';
      export * from 'b';
      const c = require('c');
      await import('d');
    `;
    const result = auditImports(source, 'test.ts');
    expect(result.imports).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('auditGraph', () => {
  test('cycle detection with path joined by ->', () => {
    const edges = new Map([
      ['a', new Set(['b'])],
      ['b', new Set(['c'])],
      ['c', new Set(['a'])],
    ]);
    const errors = auditGraph(edges);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toContain(' -> ');
  });

  test('self edge cycle', () => {
    const edges = new Map([
      ['a', new Set(['a'])],
    ]);
    const errors = auditGraph(edges);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toContain(' -> ');
  });

  test('absent nodes produce no cycles', () => {
    const edges = new Map([
      ['a', new Set(['b'])],
      ['b', new Set([])],
    ]);
    const errors = auditGraph(edges);
    expect(errors).toEqual([]);
  });

  test('DAG diamond produces no cycles', () => {
    const edges = new Map([
      ['a', new Set(['b', 'c'])],
      ['b', new Set(['d'])],
      ['c', new Set(['d'])],
      ['d', new Set([])],
    ]);
    const errors = auditGraph(edges);
    expect(errors).toEqual([]);
  });

  test('multiple cycles detected', () => {
    const edges = new Map([
      ['a', new Set(['b'])],
      ['b', new Set(['a'])],
      ['c', new Set(['d'])],
      ['d', new Set(['c'])],
    ]);
    const errors = auditGraph(edges);
    expect(errors.length).toBeGreaterThanOrEqual(2);
  });

  test('cycle path contains all nodes in cycle', () => {
    const edges = new Map([
      ['x', new Set(['y'])],
      ['y', new Set(['z'])],
      ['z', new Set(['x'])],
    ]);
    const errors = auditGraph(edges);
    expect(errors.length).toBeGreaterThan(0);
    const path = errors[0];
    expect(path).toContain('x');
    expect(path).toContain('y');
    expect(path).toContain('z');
  });
});
