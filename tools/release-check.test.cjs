// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { mkdirSync, mkdtempSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

let releasePlan;
beforeAll(async () => {
  ({ releasePlan } = await import('./release-check.mjs'));
});

const npm = (name, version) => ({ name, version, kind: 'npm', dir: 'packages/x' });
const crate = (name, version) => ({ name, version, kind: 'crate', dir: 'crates/x' });
const publication = (name, version) => ({ name, version, integrity: 'sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' });
const tag = (kit, version) => ({ name: kit + '-v' + version, kit, version, commit: 'b'.repeat(40) });

test('a unit whose tag and release record already carry the manifest version needs nothing', () => {
  const lines = releasePlan({
    units: [npm('@ever-co/money', '0.1.1'), crate('ever-money', '0.1.1')],
    tags: [tag('ever-money', '0.1.1')],
    published: [publication('@ever-co/money', '0.1.1')],
  });
  expect(lines).toEqual([
    'NOTHING @ever-co/money 0.1.1: tag ever-money-v0.1.1 and the release record already carry it',
    'NOTHING ever-money 0.1.1: tag ever-money-v0.1.1 carries it; crates.io publish is held until the public launch',
  ]);
});

test('a manifest version with no tag and no publication names the tag and the publication it needs', () => {
  const lines = releasePlan({
    units: [npm('@ever-co/money', '0.1.2'), crate('ever-money', '0.1.2')],
    tags: [tag('ever-money', '0.1.1')],
    published: [publication('@ever-co/money', '0.1.1')],
  });
  expect(lines).toEqual([
    'WOULD TAG ever-money-v0.1.2 on the commit that carries @ever-co/money 0.1.2',
    'WOULD PUBLISH @ever-co/money 0.1.2 with pnpm release:private, after ever-money-v0.1.2 exists ' +
      '(published: 0.1.1; tags: 0.1.1)',
    'WOULD TAG ever-money-v0.1.2 on the commit that carries ever-money 0.1.2',
    'HELD ever-money 0.1.2: nothing is published to crates.io before the public launch; users depend on ' +
      'the crate by git tag',
  ]);
});

test('a superseded publication and its crate twin cannot be released again', () => {
  const lines = releasePlan({
    units: [npm('@ever-co/money', '0.1.0'), crate('ever-money', '0.1.0')],
    tags: [tag('ever-money', '0.1.1')],
    published: [publication('@ever-co/money', '0.1.0'), publication('@ever-co/money', '0.1.1')],
    excluded: [{ name: '@ever-co/money', version: '0.1.0' }],
  });
  expect(lines).toEqual([
    'HELD @ever-co/money 0.1.0: superseded publication, choose a new version',
    'HELD ever-money 0.1.0: superseded publication, choose a new version',
  ]);
});

test('an exclusion alone holds only the exact version, even when its tag still exists', () => {
  const lines = releasePlan({
    units: [npm('@ever-co/a-nestjs', '0.1.1'), crate('ever-module-a', '0.1.1'),
      npm('@ever-co/b', '0.1.1'), npm('@ever-co/c', '0.1.2')],
    tags: [tag('ever-module-a', '0.1.1')],
    published: [],
    excluded: [{ name: '@ever-co/a-nestjs', version: '0.1.1' }, { name: '@ever-co/c', version: '0.1.1' }],
  });
  expect(lines).toEqual([
    expect.stringMatching(/^HELD @ever-co\/a-nestjs 0\.1\.1:/),
    expect.stringMatching(/^HELD ever-module-a 0\.1\.1:/),
    expect.stringMatching(/^WOULD PUBLISH @ever-co\/b 0\.1\.1 /),
    expect.stringMatching(/^WOULD PUBLISH @ever-co\/c 0\.1\.2 /),
  ]);
});

test('a different package in the shared snapshot cannot retire a local crate by slug', () => {
  const lines = releasePlan({
    units: [npm('@ever-co/a-nestjs', '0.1.1'), crate('ever-module-a', '0.1.1')],
    tags: [tag('ever-module-a', '0.1.1')],
    published: [publication('@ever-co/a-nestjs', '0.1.1')],
    excluded: [{ name: '@ever-co/a', version: '0.1.1' }],
  });
  expect(lines.map(line => line.split(' ')[0])).toEqual(['NOTHING', 'NOTHING']);
});

test('a package with no crate twin releases from the published set alone', () => {
  const lines = releasePlan({
    units: [npm('@ever-co/nestjs-tenancy', '0.1.0'), npm('@ever-co/nestjs-orm', '0.1.1')],
    tags: [],
    published: [publication('@ever-co/nestjs-tenancy', '0.1.0')],
  });
  expect(lines).toEqual([
    'NOTHING @ever-co/nestjs-tenancy 0.1.0: the release record already carries it; it publishes from a ' +
      'reviewed merge commit, no tag of its own',
    'WOULD PUBLISH @ever-co/nestjs-orm 0.1.1 with pnpm release:private (published: none; tags: none)',
  ]);
});

function fixture() {
  const repo = mkdtempSync(join(tmpdir(), 'archives-'));
  const directory = join(repo, 'packs');
  mkdirSync(directory);
  const publications = [];
  const excluded = [];
  function add(slug, algorithm = 'sha512') {
    const name = '@ever-co/' + slug;
    const version = '0.1.0';
    const dir = join(repo, 'packages', slug);
    mkdirSync(join(dir, 'src'), { recursive: true });
    const manifest = { name, version, description: 'fixture' };
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest));
    for (const file of ['README.md', 'CHANGELOG.md', 'src/index.ts']) writeFileSync(join(dir, file), '');
    const bytes = Buffer.from([0x1f, 0x8b, 0x00, 0xff]);
    const integrity = algorithm + '-' + createHash(algorithm).update(bytes).digest('base64');
    publications.push({ name, version, integrity });
    return { file: join(directory, 'ever-co-' + slug + '-' + version + '.tgz'), bytes };
  }
  function check(...args) {
    writeFileSync(join(repo, 'snapshot.json'), JSON.stringify({ publications, excluded }));
    return spawnSync(process.execPath, [join(__dirname, 'release-check.mjs'), '--repo', repo,
      '--published', 'snapshot.json', '--verify-archives', ...args], { encoding: 'utf8' });
  }
  return { add, publications, excluded, check };
}

test('verifies raw bytes for both digest algorithms without git, pack commands or a version plan', () => {
  const { add, publications, excluded, check } = fixture();
  for (const algorithm of ['sha256', 'sha512']) {
    const { file, bytes } = add(algorithm);
    writeFileSync(file, bytes);
  }
  add('candidate');
  publications.at(-1).version = '0.0.9';
  add('retired');
  excluded.push({ name: '@ever-co/retired', version: '0.1.0' });
  publications.push(publication('@ever-co/elsewhere', '0.1.0'));
  const result = check('packs');
  expect(result.status).toBe(0);
  expect(result.stderr).toBe('');
  expect(result.stdout.trim().split(/\r?\n/)).toEqual([
    'ARCHIVE SKIP @ever-co/candidate@0.1.0 (unrecorded)',
    'ARCHIVE SKIP @ever-co/retired@0.1.0 (superseded)',
    'ARCHIVE MATCH @ever-co/sha256@0.1.0',
    'ARCHIVE MATCH @ever-co/sha512@0.1.0',
    'archive check: 2 matched, 0 failed, 2 skipped.',
  ]);
});

test('reports every changed, missing, non-file or ambiguous archive and keeps matching other versions', () => {
  const { add, publications, check } = fixture();
  const changed = add('changed');
  changed.bytes[2] ^= 1;
  writeFileSync(changed.file, changed.bytes);
  const duplicate = add('duplicate');
  writeFileSync(duplicate.file, duplicate.bytes);
  publications.push(publication('@ever-co/duplicate', '0.1.0'));
  add('missing');
  mkdirSync(add('directory').file);
  const ok = add('valid');
  writeFileSync(ok.file, ok.bytes);
  const result = check('packs');
  expect(result.status).toBe(1);
  expect(result.stderr).toMatch(/ARCHIVE FAIL @ever-co\/changed@0\.1\.0 .*integrity mismatch/);
  expect(result.stderr).toMatch(/ARCHIVE FAIL @ever-co\/duplicate@0\.1\.0 .*duplicate publication/);
  expect(result.stderr).toMatch(/ARCHIVE FAIL @ever-co\/missing@0\.1\.0 .*ENOENT/);
  expect(result.stderr).toMatch(/ARCHIVE FAIL @ever-co\/directory@0\.1\.0 .*regular file/);
  expect(result.stdout).toContain('archive check: 1 matched, 4 failed, 0 skipped.');
  expect(result.stdout).not.toMatch(/NOTHING|WOULD/);
});

test('cannot report success with zero eligible versions or silently fall back to planning', () => {
  const { add, publications, check } = fixture();
  add('new');
  publications.length = 0;
  const empty = check('packs');
  expect(empty.status).toBe(1);
  expect(empty.stderr).toContain('No eligible recorded versions');
  for (const args of [[], [''], ['snapshot.json'], ['packs', '--verify-archives', 'other']]) {
    const result = check(...args);
    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
  }
});
