// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
import { existsSync, globSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { packages, read } from './workspace.mjs';

function escapeMarkdown(text) {
  if (text === null || text === undefined) return '';
  return String(text).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}


function collectRuntimeDeps(pkg) {
  return [['dependencies', ''], ['optionalDependencies', ' (optional)'], ['peerDependencies', ' (peer)']]
    .flatMap(([group, suffix]) => Object.entries(pkg[group] ?? {}).map(([name, version]) =>
      name + '@' + version + suffix)).sort().join(', ') || 'None';
}

function generateCatalogContent(packages) {
  const sortedPackages = [...packages].sort((a, b) => a.name.localeCompare(b.name, 'en'));

  let content = '# Package Catalog\n\n';
  content += '| Package | Version | Description | Runtime dependencies |\n';
  content += '| --- | --- | --- | --- |\n';

  for (const pkg of sortedPackages) {
    const nameLink = `[${escapeMarkdown(pkg.name)}](${pkg.readmeRelPath})`;
    const version = escapeMarkdown(pkg.version);
    const description = escapeMarkdown(pkg.description);
    const deps = escapeMarkdown(collectRuntimeDeps(pkg));

    content += `| ${nameLink} | ${version} | ${description} | ${deps} |\n`;
  }

  const metadata = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--no-deps'], {
    encoding: 'utf8',
  }));
  content += '\n## Rust crates\n\n';
  content += '| Crate | Version | Description | Runtime dependencies |\n| --- | --- | --- | --- |\n';
  const crates = metadata.packages.sort((a, b) => a.name.localeCompare(b.name, 'en'));
  const allowed = new Set(['serde', 'icu_locale', ...crates.map(c => c.name)]);
  for (const crate of crates) {
    const dir = relative(process.cwd(), dirname(crate.manifest_path)).split(sep).join('/');
    const name = crate.name.replace(/^ever-module-/, '');
    assert.equal(dir, 'crates/' + name);
    assert.deepEqual(crate.publish, [], 'Crates must remain private');
    assert.equal(crate.license, 'Apache-2.0');
    assert(crate.description?.trim());
    assert.match(crate.name, /^ever-module-[a-z][a-z0-9-]*$/);
    for (const file of ['README.md', 'CHANGELOG.md', 'src/lib.rs']) assert(existsSync(join(dir, file)), file);
    const adapter = name === 'repository-sea-orm';
    const twins = adapter ? ['typeorm', 'mikro-orm'] : [name === 'registry' ? 'module' : name];
    for (const id of twins) {
      const twinName = id === 'catalog' ? '@ever-co/catalog-nestjs' : '@ever-co/nestjs-' + id;
      const twin = sortedPackages.find(pkg => pkg.name === twinName);
      assert.equal(twin?.version, crate.version, 'Mismatched or missing TypeScript twin for ' + crate.name);
    }
    assert(globSync('spec/' + name + '/vectors/*.json').length > 0);
    const deps = crate.dependencies.filter(dep => dep.kind !== 'dev').map(dep => {
      const driver = adapter && ['sea-orm', 'tokio'].includes(dep.name);
      const payload = name === 'events' && dep.name === 'serde_json';
      const catalog = name === 'catalog' && ['chrono', 'serde_json'].includes(dep.name);
      assert((allowed.has(dep.name) || driver || payload || catalog) && dep.kind === null, 'Unexpected dependency ' + dep.name);
      return dep.name + '@' + dep.req;
    }).sort().join(', ') || 'None';
    content += '| [' + crate.name + '](' + dir + '/README.md) | ' + crate.version +
      ' | ' + escapeMarkdown(crate.description) + ' | ' + escapeMarkdown(deps) + ' |\n';
  }
  return content;
}


function apiReport(dir) {
  const declarations = globSync('dist/**/*.d.{ts,cts,mts}', { cwd: dir }).map(f => f.replaceAll('\\', '/')).sort();
  if (!declarations.length) throw new Error('Missing built declarations in ' + dir);
  return '# API report\n' + declarations.map(file =>
    '\n## ' + file + '\n\n```ts\n' + read(join(dir, file)).trimEnd() + '\n```\n'
  ).join('');
}

const all = packages();
const reports = [['CATALOG.md', generateCatalogContent(all)], ...all.map(pkg =>
  [join(pkg.dir, 'api.md'), apiReport(pkg.dir)])];
for (const [file, content] of reports) {
  if (process.argv.includes('--write')) writeFileSync(file, content);
  else if (!existsSync(file) || read(file) !== content) {
    console.error('Outdated report:', file, '– run pnpm reports after building');
    process.exitCode = 1;
  }
}
