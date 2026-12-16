// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
const { createHash } = require('node:crypto');
const { existsSync, mkdtempSync, linkSync, symlinkSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
let stageArtifacts, checkPackage, releases;
beforeAll(async () => {
  ({ stageArtifacts, releases } = await import('./release-inputs.mjs'));
  ({ checkPackage } = await import('./check-package.mjs'));
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'module-release-'));
  const source = join(root, 'input');
  mkdirSync(source);
  const target = join(root, 'output');
  const bytes = Buffer.from('small test payload');
  const entries = ['first', 'second'].map(id => ({
    name: '@ever-co/' + id, version: '1.2.3', file: id + '-1.2.3.tgz',
    integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
  }));
  for (const e of entries) writeFileSync(join(source, e.file), bytes);
  return { source, target, entries, bytes, stage: () => stageArtifacts(source, target, entries) };
}

test('repeating a verified install preserves the approved bytes', () => {
  const { stage, entries, target, bytes } = fixture();
  stage();
  stage();
  for (const e of entries) expect(readFileSync(join(target, e.file))).toEqual(bytes);
});

test('rejects a bad second archive before copying the first', () => {
  const { stage, source, entries, target } = fixture();
  writeFileSync(join(source, entries[1].file), 'changed');
  expect(stage).toThrow(/integrity/);
  expect(existsSync(target)).toBe(false);
});

test('rejects source and destination directory links', () => {
  const { entries, source, target } = fixture();
  const link = join(source, '..', 'alias');
  symlinkSync(source, link, process.platform === 'win32' ? 'junction' : 'dir');
  expect(() => stageArtifacts(link, target, entries)).toThrow(/directory/);
  expect(() => stageArtifacts(source, link, entries)).toThrow(/directory/);
});

test('rejects a conflicting destination before filling missing entries', () => {
  const { stage, entries, target } = fixture();
  mkdirSync(target);
  writeFileSync(join(target, entries[1].file), 'unrelated');
  expect(stage).toThrow(/integrity/);
  expect(existsSync(join(target, entries[0].file))).toBe(false);
});

test('an unexpected existing file cannot be silently replaced', () => {
  const { stage, entries, target } = fixture();
  stage();
  const out = join(target, entries[0].file);
  writeFileSync(out, 'changed');
  expect(stage).toThrow(/integrity/);
  expect(readFileSync(out, 'utf8')).toBe('changed');
});

test('rejects multiply linked inputs and directories', () => {
  const { stage, entries, target, source } = fixture();
  linkSync(join(source, entries[0].file), join(source, 'other'));
  expect(stage).toThrow(/regular/);
  expect(() => stageArtifacts(join(source, 'other'), target, entries)).toThrow(/directory/);
});

test('rejects missing inputs and an empty allowlist', () => {
  const { entries, source, target } = fixture();
  expect(() => stageArtifacts(target, source, entries)).toThrow(/not found/);
  expect(() => stageArtifacts(source, target, [])).toThrow(/Empty/);
});

test.each([{ file: '../first-1.2.3.tgz' }, { file: 'C:\\first-1.2.3.tgz' },
  { file: '/abs.tgz' }, { name: '@ever-co/../first' }, { version: '^1.2.3' }])(
  'rejects malformed entries %#', edit => {
    const { entries, source, target } = fixture();
    expect(() => stageArtifacts(source, target, [{ ...entries[0], ...edit }])).toThrow(/manifest/);
    expect(() => stageArtifacts(source, target, [entries[0], entries[0]])).toThrow(/manifest/);
  });

const pkg = (name, version, tag = 'module') => ({
  name: '@ever-co/example', nx: { tags: ['layer:' + tag] }, dependencies: { [name]: version },
});

test('module and kit may consume pinned, released primitive roots only', () => {
  expect(releases.length).toBeGreaterThan(0);
  for (const { name, version } of releases) {
    for (const layer of ['module', 'kit']) {
      const entry = pkg(name, version, layer);
      expect(checkPackage(entry, [name], new Map())).toEqual([]);
      expect(checkPackage(entry, [name + '/rest'], new Map())).toContainEqual(expect.stringContaining('subpath'));
      expect(checkPackage(entry, [name], new Map([[name, 'kit']]))).toContainEqual(expect.stringContaining('shadow'));
      expect(checkPackage({ ...entry, name, dependencies: {} }, [], new Map())).toContainEqual(expect.stringContaining('shadow'));
      for (const key of ['peerDependencies', 'optionalDependencies']) {
        expect(checkPackage({ ...entry, [key]: entry.dependencies }, [name], new Map())).toContainEqual(expect.stringContaining('exact'));
      }
      for (const v of ['workspace:^', '*', '^' + version, '0.0.0', 'file:other.tgz']) {
        expect(checkPackage(pkg(name, v, layer), [name], new Map())).toContainEqual(expect.stringContaining('exact'));
      }
    }
  }
  expect(checkPackage(pkg('@ever-co/unknown', '0.1.0'), ['@ever-co/unknown'], new Map()))
    .toContainEqual(expect.stringContaining('unknown'));
});
