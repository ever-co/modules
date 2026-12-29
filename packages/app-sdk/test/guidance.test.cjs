// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
const { execFileSync } = require('node:child_process');
const {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const manifest = require('../package.json');

const root = join(__dirname, '..');
const topics = [
  'approval',
  'authoring',
  'build',
  'data',
  'desktop',
  'identity',
  'security',
  'services',
  'setup',
  'testing',
  'tools',
].map((name) => name + '.md');

function documents() {
  const dir = join(root, 'agents');
  const files = readdirSync(dir, { withFileTypes: true });
  expect(files.map((file) => file.name).sort()).toEqual(topics);
  expect(files.every((file) => file.isFile())).toBe(true);
  return new Map(topics.map((name) => [name, readFileSync(join(dir, name), 'utf8')]));
}

function checkLinks(docs) {
  const index = docs.get('authoring.md');
  if (index.split('\n')[0] !== '<!-- ' + manifest.name + ' ' + manifest.version + ' -->') {
    throw new Error('SDK version mismatch');
  }
  const reachable = new Set(['authoring.md']);
  for (const [file, text] of docs) {
    for (const target of text.split('](').slice(1)) {
      const match = /^([a-z]+\.md)\)/.exec(target);
      if (!match || !docs.has(match[1])) throw new Error('Broken link in ' + file);
      if (file === 'authoring.md') reachable.add(match[1]);
    }
  }
  expect([...reachable].sort()).toEqual(topics);
}

test('the installed SDK carries a version-matched index with working local links', () => {
  expect(manifest.files).toContain('agents');
  const docs = documents();
  checkLinks(docs);
  const index = docs.get('authoring.md');
  docs.set('authoring.md', index.replace(manifest.version, '0.0.0'));
  expect(() => checkLinks(docs)).toThrow('SDK version mismatch');
  docs.set('authoring.md', index + '\n[missing](missing.md)');
  expect(() => checkLinks(docs)).toThrow('Broken link');
});

test('the setup and build prompts have explicit handoffs and carry no environment details', () => {
  const docs = documents();
  for (const text of docs.values()) {
    expect(text).not.toMatch(
      /https?:\/\/|localhost|\b\d{1,3}(?:\.\d{1,3}){3}\b|-----BEGIN|Bearer\s+\S+/i,
    );
  }
  const build = docs.get('build.md');
  for (const command of ['app check', 'app guide check', 'dev'])
    expect(build).toContain('ever one ' + command);
  expect(build).toContain('Stop before every deployment');
  expect(build).toContain('every new or wider right');
  const setup = docs.get('setup.md');
  const steps = setup.split(/^## \d+\. /m).slice(1);
  expect(steps.length).toBeGreaterThanOrEqual(7);
  for (const step of steps) {
    expect(step).toMatch(/^(Agent|Person) /);
    for (const marker of ['Check ', 'Way back ', 'Stop here if ']) expect(step).toContain(marker);
  }
  const people = steps.filter((step) => step.startsWith('Person ')).join('\n');
  for (const action of [
    'accounts',
    'sign in',
    'payment',
    'name servers',
    'cloud rights',
    'accept the plan',
    'recovery codes',
  ]) {
    expect(people).toContain(action);
  }
  expect(setup).toContain('Stop at every Person step');
});

test('every SDK guide example type-checks and runs using the public package exports', () => {
  const dir = mkdtempSync(join(tmpdir(), 'worker-guide-'));
  const scope = join(dir, 'node_modules', '@ever-co');
  mkdirSync(scope, { recursive: true });
  symlinkSync(root, join(scope, 'app-sdk'), process.platform === 'win32' ? 'junction' : 'dir');
  const examples = [];
  for (const [name, text] of documents()) {
    const parts = text.split('```');
    expect(parts.length % 2).toBe(1);
    expect(text).not.toContain('~~~');
    for (let i = 1; i < parts.length; i += 2) {
      expect(parts[i]).toMatch(/^ts\n/);
      const file = name.slice(0, -3) + '-' + i + '.mts';
      writeFileSync(join(dir, file), parts[i].slice(3));
      examples.push(file);
    }
  }
  expect(examples.length).toBeGreaterThanOrEqual(3);
  const run = (args) => execFileSync(process.execPath, args, { cwd: dir, timeout: 15000 });
  run([
    require.resolve('typescript/bin/tsc'),
    '--ignoreConfig',
    '--strict',
    '--module',
    'nodenext',
    '--target',
    'es2023',
    '--lib',
    'es2023,dom',
    '--noUncheckedIndexedAccess',
    '--noEmitOnError',
    ...examples,
  ]);
  for (const file of examples) run([file.replace(/\.mts$/, '.mjs')]);
}, 30000);
