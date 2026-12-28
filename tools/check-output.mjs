// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
import { globSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { auditImports } from './check-imports.mjs';
import { checkPackage } from './check-package.mjs';
import { read } from './workspace.mjs';

const portable = path => path.replaceAll('\\', '/');

export function checkDistribution(pkg, layers) {
  const cwd = resolve(pkg.dir, 'dist');
  const files = globSync('**/*.{js,cjs,mjs,d.ts,d.cts,d.mts}', { cwd }).sort();
  return checkOutput(pkg, layers, files.map(file => [file, read(resolve(cwd, file))]));
}

// Check every chunk and declaration, including files Node skips under module-sync.
export function checkOutput(pkg, layers, files) {
  const errors = [];
  const external = new Set();
  const built = new Set(files.map(([file]) => './dist/' + portable(file)));
  const entry = pkg.exports?.['.'];
  const sync = entry?.['module-sync'];
  // A direct module-sync target uses the adjacent ESM declaration.
  if (sync !== undefined && (typeof sync === 'string'
    ? sync !== entry.import?.default
    : sync?.default !== entry.import?.default || sync?.types !== entry.import?.types)) {
    errors.push(pkg.name + ': module-sync must select the import entry and types');
  }
  for (const [condition, js, types] of [
    ['import', /\.m?js$/, /\.d\.m?ts$/],
    ['require', /\.cjs$/, /\.d\.cts$/],
  ]) {
    for (const [key, suffix] of [['default', js], ['types', types]]) {
      const path = entry?.[condition]?.[key];
      if (!built.has(path) || !suffix.test(path)) {
        errors.push(pkg.name + ': missing or invalid ' + condition + '.' + key + ' entry ' + path);
      }
    }
  }
  for (const [file, source] of files) {
    const audit = auditImports(source, pkg.name + '/dist/' + file);
    errors.push(...audit.errors);
    for (const spec of audit.imports) {
      const path = portable(spec);
      if (!/^\.{1,2}(?:\/|$)/.test(path)) {
        external.add(spec);
        continue;
      }
      const target = posix.join(posix.dirname(portable(file)), path);
      if (target === '..' || target.startsWith('../')) {
        errors.push(pkg.name + ': import outside dist in ' + file + ': ' + spec);
      }
    }
  }
  // Source policy still checks unused dependencies, including erased types.
  return errors.concat(checkPackage(pkg, external, layers, { checkUnused: false }));
}
