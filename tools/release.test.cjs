// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
const { spawnSync } = require('node:child_process');
const { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

// Use a synthetic workspace and a local argument recorder. No registry or package manager runs.
function release(snapshot, mode = []) {
  const cwd = mkdtempSync(join(tmpdir(), 'release-cli-'));
  const folder = join(cwd, 'packages', 'demo');
  mkdirSync(join(folder, 'src'), { recursive: true });
  for (const file of ['README.md', 'CHANGELOG.md', 'src/index.ts']) writeFileSync(join(folder, file), '');
  writeFileSync(join(folder, 'package.json'), JSON.stringify({
    name: '@ever-co/demo', version: '0.2.0', description: 'Fixture',
    publishConfig: { registry: 'https://npm.pkg.github.com', access: 'restricted' },
  }));
  const tools = join(cwd, 'tools');
  mkdirSync(tools);
  for (const file of ['release.mjs', 'release-gate.mjs', 'workspace.mjs']) {
    copyFileSync(join(__dirname, file), join(tools, file));
  }
  writeFileSync(join(tools, 'release-registry.json'), JSON.stringify(snapshot));
  const recorder = join(cwd, 'recorder.cjs');
  writeFileSync(recorder, 'console.log(JSON.stringify(process.argv.slice(2)))');
  return spawnSync(process.execPath, ['tools/release.mjs', '@ever-co/demo', '0.2.0', ...mode], {
    cwd, encoding: 'utf8', env: { npm_execpath: recorder },
  });
}

const record = { name: '@ever-co/demo', version: '0.2.0', integrity: 'sha512-AAAA' };
const args = ['publish', '--ignore-scripts', '--access', 'restricted', '--registry', 'https://npm.pkg.github.com'];

test.each([
  [{ publications: [record] }, 'already published'],
  [{ publications: [], excluded: ['@ever-co/demo@0.2.0'] }, 'superseded'],
  [{ publications: [record], excluded: [record] }, 'superseded'],
  [{ publications: {} }, 'needs a publications array'],
])('refuse %j before invoking the manager', (snapshot, message) => {
  const run = release(snapshot, ['--publish']);
  expect(run.status).toBe(1);
  expect(run.stderr).toContain(message);
  expect(run.stdout).toBe('');
});

test('a dry run can still inspect an existing version', () => {
  const run = release({ publications: [record] });
  expect(run.status).toBe(0);
  expect(JSON.parse(run.stdout)).toEqual([...args, '--dry-run']);
});

test('different package and version records leave the manager arguments unchanged', () => {
  const run = release({
    publications: [{ ...record, name: '@ever-co/other' }, { ...record, version: '0.1.0' }],
    excluded: ['@ever-co/demo@0.1.0'],
  }, ['--publish']);
  expect(run.status).toBe(0);
  expect(JSON.parse(run.stdout)).toEqual(args);
});
