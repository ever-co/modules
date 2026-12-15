// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
import { existsSync, globSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
