// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
const { spawnSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');

let compareReleases, twinOf, checkPins, fromPackument, parseExpect, parseSnapshot;
beforeAll(async () => {
  ({ compareReleases, twinOf, checkPins, fromPackument, parseExpect, parseSnapshot } =
    await import('./release-gate.mjs'));
});

const npm = (name, version) => ({ name, version, kind: 'npm', path: 'packages/x/package.json' });
const crate = (name, version) => ({ name, version, kind: 'crate', path: 'crates/x/Cargo.toml' });
const publication = (name, version, commit, integrity = 'sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=') =>
  ({ name, version, integrity, source: { repo: 'modules', commit } });
const tag = (kit, version, commit) => ({ name: kit + '-v' + version, kit, version, commit });

/** Manifest versions per revision, so the rules can be tested without a checkout. */
const source = revisions => (unit, revision) => revisions[revision]?.[unit.name] ?? null;

// The money shape as it stands: published 0.1.0 and 0.1.1, one tag only, for 0.1.1.
const money = {
  units: [npm('@ever-co/money', '0.1.1'), crate('ever-money', '0.1.1')],
  tags: [tag('ever-money', '0.1.1', 'b'.repeat(40))],
  published: [
    publication('@ever-co/money', '0.1.0', 'a'.repeat(40)),
    publication('@ever-co/money', '0.1.1', 'b'.repeat(40)),
  ],
  read: source({
    HEAD: { '@ever-co/money': '0.1.1', 'ever-money': '0.1.1' },
    [ 'a'.repeat(40) ]: { '@ever-co/money': '0.1.0', 'ever-money': '0.1.0' },
    [ 'b'.repeat(40) ]: { '@ever-co/money': '0.1.1', 'ever-money': '0.1.1' },
  }),
};

test('a published version with no tag of its own is named against the tag that does exist', () => {
  const { failures } = compareReleases({ ...money, rev: 'HEAD', origin: 'primitives' });
  expect(failures).toHaveLength(1);
  expect(failures[0]).toContain('FAIL UNTAGGED @ever-co/money 0.1.0');
  expect(failures[0]).toContain('expected tag ever-money-v0.1.0');
  expect(failures[0]).toContain('ever-money-v0.1.1');
  expect(failures[0]).toContain('published versions are 0.1.0, 0.1.1');
});

test('the same releases pass once every published version has a tag', () => {
  const tags = [...money.tags, tag('ever-money', '0.1.0', 'a'.repeat(40))];
  const { failures } = compareReleases({ ...money, tags, rev: 'HEAD', origin: 'primitives' });
  expect(failures).toEqual([]);
});

test('a tag that names a version the tagged source does not carry is a mismatch', () => {
  const tags = [tag('ever-money', '0.1.2', 'c'.repeat(40))];
  const published = [publication('@ever-co/money', '0.1.2', 'c'.repeat(40))];
  const { failures } = compareReleases({
    rev: 'HEAD', origin: 'primitives', tags, published,
    units: [npm('@ever-co/money', '0.1.2'), crate('ever-money', '0.1.2')],
    read: source({
      HEAD: { '@ever-co/money': '0.1.2', 'ever-money': '0.1.2' },
      [ 'c'.repeat(40) ]: { '@ever-co/money': '0.1.1', 'ever-money': '0.1.1' },
    }),
  });
  expect(failures).toContainEqual(expect.stringContaining('FAIL TAG-VERSION ever-money-v0.1.2'));
  expect(failures).toContainEqual(expect.stringContaining('the tagged @ever-co/money says 0.1.1'));
  expect(failures).toContainEqual(expect.stringContaining('FAIL TAG-VERSION ever-money-v0.1.2'));
});

test('a published version whose recorded commit carries another version is a mismatch', () => {
  const { failures } = compareReleases({
    rev: 'HEAD', origin: 'primitives',
    units: [npm('@ever-co/money', '0.1.1'), crate('ever-money', '0.1.1')],
    tags: [tag('ever-money', '0.1.1', 'b'.repeat(40))],
    published: [publication('@ever-co/money', '0.1.1', 'a'.repeat(40))],
    read: source({
      HEAD: { '@ever-co/money': '0.1.1', 'ever-money': '0.1.1' },
      [ 'a'.repeat(40) ]: { '@ever-co/money': '0.1.0', 'ever-money': '0.1.0' },
      [ 'b'.repeat(40) ]: { '@ever-co/money': '0.1.1', 'ever-money': '0.1.1' },
    }),
  });
  expect(failures).toHaveLength(1);
  expect(failures).toContainEqual(expect.stringContaining('FAIL ANCHOR @ever-co/money: published 0.1.1'));
  expect(failures).toContainEqual(expect.stringContaining('carries 0.1.0'));
});

test('a tag nobody published fails only for a kit the registry does publish', () => {
  const units = [npm('@ever-co/nestjs-context', '0.1.0'), crate('ever-module-context', '0.1.0')];
  const tags = [tag('ever-module-context', '0.1.0', 'a'.repeat(40)), tag('ever-module-context', '0.2.0', 'b'.repeat(40))];
  const read = source({
    HEAD: { '@ever-co/nestjs-context': '0.1.0', 'ever-module-context': '0.1.0' },
    [ 'a'.repeat(40) ]: { '@ever-co/nestjs-context': '0.1.0', 'ever-module-context': '0.1.0' },
    [ 'b'.repeat(40) ]: { '@ever-co/nestjs-context': '0.2.0', 'ever-module-context': '0.2.0' },
  });
  const published = [publication('@ever-co/nestjs-context', '0.1.0', 'a'.repeat(40))];
  expect(compareReleases({ rev: 'HEAD', origin: 'modules', units, tags, published, read }).failures)
    .toContainEqual(expect.stringContaining('FAIL UNPUBLISHED ever-module-context-v0.2.0'));

  const cratesOnly = { units: [crate('ever-module-registry', '0.1.0')], tags: [tag('ever-module-registry', '0.1.0', 'a'.repeat(40))], published: [] };
  const offline = compareReleases({
    ...cratesOnly, rev: 'HEAD', origin: 'modules',
    read: source({ HEAD: { 'ever-module-registry': '0.1.0' }, [ 'a'.repeat(40) ]: { 'ever-module-registry': '0.1.0' } }),
  });
  expect(offline.failures).toEqual([]);
  expect(offline.notes).toContainEqual(expect.stringContaining('unreleased ever-module-registry 0.1.0'));
});

test('a manifest newer than the published set warns instead of failing', () => {
  const { failures, warnings } = compareReleases({
    rev: 'HEAD', origin: 'primitives',
    units: [npm('@ever-co/money', '0.1.2'), crate('ever-money', '0.1.2')],
    tags: [tag('ever-money', '0.1.1', 'b'.repeat(40))],
    published: [publication('@ever-co/money', '0.1.1', 'b'.repeat(40))],
    read: source({
      HEAD: { '@ever-co/money': '0.1.2', 'ever-money': '0.1.2' },
      [ 'b'.repeat(40) ]: { '@ever-co/money': '0.1.1', 'ever-money': '0.1.1' },
    }),
  });
  expect(failures).toEqual([]);
  expect(warnings).toContainEqual(expect.stringContaining('WARN UNPUBLISHED @ever-co/money 0.1.2'));
  expect(warnings[0]).toContain('published versions are 0.1.1');
});

test('a package and its Rust twin must carry one version', () => {
  const { failures } = compareReleases({
    rev: 'HEAD', origin: 'modules',
    units: [npm('@ever-co/nestjs-context', '0.1.1'), crate('ever-module-context', '0.1.0')],
    tags: [tag('ever-module-context', '0.1.0', 'a'.repeat(40))],
    published: [publication('@ever-co/nestjs-context', '0.1.0', 'a'.repeat(40))],
    read: source({
      HEAD: { '@ever-co/nestjs-context': '0.1.1', 'ever-module-context': '0.1.0' },
      [ 'a'.repeat(40) ]: { '@ever-co/nestjs-context': '0.1.0', 'ever-module-context': '0.1.0' },
    }),
  });
  expect(failures).toContainEqual(expect.stringContaining('FAIL TWIN @ever-co/nestjs-context 0.1.1 and crate ever-module-context 0.1.0'));
});

const crates = [crate('ever-module-context', '0.1.0'), crate('ever-module-repository-sea-orm', '0.1.0'), crate('ever-money', '0.1.0')];

test('a package is gated by the tag of its twin crate only, not by a crate that merely ends alike', () => {
  expect(twinOf('@ever-co/nestjs-context', crates).name).toBe('ever-module-context');
  expect(twinOf('@ever-co/money', crates).name).toBe('ever-money');
  expect(twinOf('@ever-co/money-nestjs', crates).name).toBe('ever-money');
  expect(twinOf('@ever-co/nestjs-orm', crates)).toBeNull();
  expect(twinOf('@ever-co/nestjs-testing', crates)).toBeNull();
});

test('a package with no crate twin releases from its commit and needs no tag', () => {
  const { failures, notes } = compareReleases({
    rev: 'HEAD', origin: 'modules',
    units: [npm('@ever-co/nestjs-orm', '0.1.1')],
    tags: [],
    published: [publication('@ever-co/nestjs-orm', '0.1.1', 'd'.repeat(40))],
    read: source({ HEAD: { '@ever-co/nestjs-orm': '0.1.1' }, [ 'd'.repeat(40) ]: { '@ever-co/nestjs-orm': '0.1.1' } }),
  });
  expect(failures).toEqual([]);
  expect(notes).toEqual([]);
});

test('the release manifest is refused when a pinned version or its digest is not published', () => {
  const published = [publication('@ever-co/money', '0.1.1', 'b'.repeat(40), 'sha512-realDigest==')];
  expect(checkPins([{ name: '@ever-co/money', version: '0.1.1', integrity: 'sha512-realDigest==' }], published)).toEqual([]);
  expect(checkPins([{ name: '@ever-co/money', version: '0.1.1', integrity: 'sha512-otherDigest==' }], published))
    .toEqual([expect.stringContaining('FAIL PIN @ever-co/money@0.1.1: the release input says sha512-otherDigest==')]);
  expect(checkPins([{ name: '@ever-co/money', version: '0.1.2', integrity: 'sha512-realDigest==' }], published))
    .toEqual([expect.stringContaining('FAIL PIN @ever-co/money@0.1.2 is a release input')]);
});

test('registry answers become published versions with their digest', () => {
  const records = fromPackument('@ever-co/money', {
    versions: {
      '0.1.10': { dist: { integrity: 'sha512-later==' } },
      '0.1.9': { dist: { integrity: 'sha512-older==' } },
      '0.2.0': {},
    },
  });
  expect(records.map(record => record.version)).toEqual(['0.1.9', '0.1.10', '0.2.0']);
  expect(records[0].integrity).toBe('sha512-older==');
  expect(records[2].integrity).toBeNull();
  expect(() => fromPackument('@ever-co/money', { versions: {} })).toThrow(/no published version/);
});

test('a snapshot or an expect input that cannot be verified is refused', () => {
  const good = { name: '@ever-co/money', version: '0.1.1', integrity: 'sha512-digest==', source: { repo: 'primitives', commit: 'b'.repeat(40) } };
  expect(parseSnapshot(JSON.stringify({ publications: [good] }), 'snapshot.json')).toEqual([good]);
  for (const edit of [{ version: '^0.1.1' }, { integrity: undefined }, { integrity: 'md5-nope' },
    { source: { repo: 'primitives', commit: 'not-a-commit' } }, { name: 'money' }]) {
    expect(() => parseSnapshot(JSON.stringify({ publications: [{ ...good, ...edit }] }), 'snapshot.json'))
      .toThrow(/malformed publication/);
  }
  expect(() => parseSnapshot(JSON.stringify({ publications: 'nope' }), 'snapshot.json')).toThrow(/publications array/);
  expect(() => parseSnapshot('{', 'snapshot.json')).toThrow(/readable JSON/);
  expect(parseExpect('@ever-co/money@0.1.1')).toEqual({ name: '@ever-co/money', version: '0.1.1', integrity: null, source: null });
  for (const entry of ['ever-money@0.1.1', '@ever-co/money', '@ever-co/money@latest', '@ever-co/money@0.1']) {
    expect(() => parseExpect(entry)).toThrow(/--expect wants/);
  }
});

const git = (root, ...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'gate-release-'));
  const id = ['-c', 'user.email=gate@example.invalid', '-c', 'user.name=gate', '-c', 'commit.gpgsign=false'];
  const commit = (...args) => {
    const result = git(root, ...id, ...args);
    if (result.status !== 0) throw new Error(result.stderr.trim());
    return result.stdout.trim();
  };
  const write = (path, text) => {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  if (git(root, 'init', '-q', '-b', 'main').status !== 0) throw new Error('git init failed');
  commit('remote', 'add', 'origin', 'https://example.invalid/ever-co/gate-fixture.git');
  write('packages/demo/package.json', JSON.stringify({ name: '@ever-co/demo', version: '0.1.0' }));
  write('crates/demo/Cargo.toml', '[package]\nname = "ever-demo"\nversion = "0.1.0"\n');
  commit('add', '-A');
  commit('commit', '-q', '-m', 'demo 0.1.0');
  const head = commit('rev-parse', 'HEAD');
  write('published.json', JSON.stringify({
    publications: [{ name: '@ever-co/demo', version: '0.1.0', integrity: 'sha512-fixture==',
      source: { repo: 'gate-fixture', commit: head } }],
  }));
  commit('tag', '-a', 'ever-demo-v0.1.0', head, '-m', 'fixture demo 0.1.0');
  const gate = () => {
    const run = spawnSync(process.execPath, [join(__dirname, 'release-gate.mjs'), '--repo', root,
      '--published', join(root, 'published.json')], { encoding: 'utf8' });
    return { status: run.status, out: run.stdout + run.stderr };
  };
  return { root, head, gate, commit, write };
}

test('the gate exits 0 when tag, manifest and published version agree and 1 when a publish has no tag', () => {
  const { root, gate, commit, write } = fixture();
  const consistent = gate();
  expect(consistent.out).toContain('gate-fixture@');
  expect(consistent.out).toContain('0 failure(s)');
  expect(consistent.status).toBe(0);

  write('packages/demo/package.json', JSON.stringify({ name: '@ever-co/demo', version: '0.2.0' }));
  write('crates/demo/Cargo.toml', '[package]\nname = "ever-demo"\nversion = "0.2.0"\n');
  commit('commit', '-q', '-am', 'demo 0.2.0');
  const published = JSON.parse(readFileSync(join(root, 'published.json'), 'utf8'));
  published.publications.push({
    name: '@ever-co/demo', version: '0.2.0', integrity: 'sha512-fixture==',
    source: { repo: 'gate-fixture', commit: git(root, 'rev-parse', 'HEAD').stdout.trim() },
  });
  writeFileSync(join(root, 'published.json'), JSON.stringify(published));

  const drifted = gate();
  expect(drifted.status).toBe(1);
  expect(drifted.out).toContain('FAIL UNTAGGED @ever-co/demo 0.2.0');
  expect(drifted.out).toContain('expected tag ever-demo-v0.2.0');
  expect(drifted.out).toContain('1 failure(s)');
});
