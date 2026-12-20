// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
const { spawnSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');

let compareReleases, twinOf, checkPins, checkLockfile, fromPackument, parseExpect, parseSnapshot;
beforeAll(async () => {
  ({ compareReleases, twinOf, checkPins, checkLockfile, fromPackument, parseExpect, parseSnapshot } =
    await import('./release-gate.mjs'));
});

const npm = (name, version) => ({ name, version, kind: 'npm', path: 'packages/x/package.json' });
const crate = (name, version) => ({ name, version, kind: 'crate', path: 'crates/x/Cargo.toml' });
const publication = (name, version, commit, integrity = 'sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=') =>
  ({ name, version, integrity, source: { repo: 'modules', commit } });
const tag = (kit, version, commit) => ({ name: kit + '-v' + version, kit, version, commit });

/** Manifest versions per revision, so the rules can be tested without a checkout. */
const source = revisions => (unit, revision) => revisions[revision]?.[unit.name] ?? null;

// The money state measured on 2026-12-19: manifest 0.1.1 at develop, one tag ever-money-v0.1.1 at the
// commit the registry packed 0.1.1 from, and 0.1.0 published earlier and named as superseded.
const money = {
  units: [npm('@ever-co/money', '0.1.1'), crate('ever-money', '0.1.1')],
  tags: [tag('ever-money', '0.1.1', 'b'.repeat(40))],
  published: [publication('@ever-co/money', '0.1.1', 'b'.repeat(40))],
  excluded: [{ name: '@ever-co/money', version: '0.1.0' }],
  read: source({
    HEAD: { '@ever-co/money': '0.1.1', 'ever-money': '0.1.1' },
    [ 'a'.repeat(40) ]: { '@ever-co/money': '0.1.0', 'ever-money': '0.1.0' },
    [ 'b'.repeat(40) ]: { '@ever-co/money': '0.1.1', 'ever-money': '0.1.1' },
  }),
};

test('manifest, tag, tagged source and the published version agreeing passes', () => {
  const { failures, warnings } = compareReleases({
    ...money, rev: 'HEAD', origin: 'primitives',
    published: [...money.published, publication('@ever-co/money', '0.1.0', 'a'.repeat(40))],
  });
  expect(failures).toEqual([]);
  expect(warnings).toContainEqual(expect.stringContaining('WARN EXCLUDED @ever-co/money 0.1.0'));
  expect(warnings[0]).toContain('has no tag ever-money-v0.1.0');
});

test('a published version inside the approved set with no tag is named against the tag that does exist', () => {
  const { failures, warnings } = compareReleases({
    ...money, excluded: [],
    published: [
      publication('@ever-co/money', '0.1.0', 'a'.repeat(40)),
      publication('@ever-co/money', '0.1.1', 'b'.repeat(40)),
    ],
    rev: 'HEAD', origin: 'primitives',
  });
  expect(failures).toHaveLength(1);
  expect(failures[0]).toContain('FAIL UNTAGGED @ever-co/money 0.1.0');
  expect(failures[0]).toContain('expected tag ever-money-v0.1.0');
  expect(failures[0]).toContain('ever-money-v0.1.1');
  expect(failures[0]).toContain('published versions are 0.1.0, 0.1.1');
  expect(warnings).toEqual([]);
});

test('a superseded version is named but never counts as the release a manifest asks for', () => {
  const { failures, warnings } = compareReleases({
    ...money, rev: 'HEAD', origin: 'primitives',
    units: [npm('@ever-co/money', '0.1.0'), crate('ever-money', '0.1.0')],
    read: source({
      HEAD: { '@ever-co/money': '0.1.0', 'ever-money': '0.1.0' },
      [ 'a'.repeat(40) ]: { '@ever-co/money': '0.1.0', 'ever-money': '0.1.0' },
      [ 'b'.repeat(40) ]: { '@ever-co/money': '0.1.1', 'ever-money': '0.1.1' },
    }),
  });
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain('WARN EXCLUDED @ever-co/money 0.1.0');
  expect(failures).toEqual([
    expect.stringContaining('FAIL UNRELEASED @ever-co/money 0.1.0'),
    expect.stringContaining('FAIL UNRELEASED ever-money 0.1.0'),
  ]);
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
  expect(offline.warnings).toEqual([]);

});

// Crates in these repositories are private by construction (crates/*/Cargo.toml `publish = false`, and
// tools/catalog.mjs asserts "Crates must remain private"), so a git tag *is* the release record; for a
// package the published version is that record. A manifest version with neither is an unreleased version
// sitting in develop, so it is a failure, and the note stays beside it to say nothing was ever published.
test('a version with neither a tag nor a publication is a failure, not a note', () => {
  const neverReleased = compareReleases({
    units: [crate('ever-module-registry', '0.1.0')], tags: [], published: [], rev: 'HEAD', origin: 'modules',
    read: source({ HEAD: { 'ever-module-registry': '0.1.0' } }),
  });
  expect(neverReleased.failures).toEqual([
    expect.stringContaining('FAIL UNRELEASED ever-module-registry 0.1.0 is the manifest at HEAD but has' +
      ' no tag ever-module-registry-v0.1.0 (published: none; tags: none)'),
  ]);
  expect(neverReleased.notes).toContainEqual(expect.stringContaining('unreleased ever-module-registry 0.1.0'));

  const packageNeverPublished = compareReleases({
    units: [npm('@ever-co/app-spec', '0.8.0')], tags: [], published: [], rev: 'HEAD', origin: 'primitives',
    read: source({ HEAD: { '@ever-co/app-spec': '0.8.0' } }),
  });
  expect(packageNeverPublished.failures).toEqual([
    expect.stringContaining('FAIL UNRELEASED @ever-co/app-spec 0.8.0 is the manifest at HEAD but has' +
      ' no published version (published: none; tags: none)'),
  ]);
});

// A hold is the gate's answer to "this manifest version is deliberately not released yet": a name, a
// version and a reason in tools/release-registry.json, next to excluded. It downgrades exactly one thing
// — the missing release record of that name and version — to a warning.
test('a held version is a warning that repeats the reason and the evidence, not a failure', () => {
  const held = [{ name: '@ever-co/app-spec', version: '0.9.0', reason: 'no consumer imports the npm half yet' }];
  const { failures, warnings, notes } = compareReleases({
    rev: 'HEAD', origin: 'primitives',
    units: [npm('@ever-co/app-spec', '0.9.0')], tags: [], published: [], held,
    read: source({ HEAD: { '@ever-co/app-spec': '0.9.0' } }),
  });
  expect(failures).toEqual([]);
  expect(warnings).toEqual([expect.stringContaining('WARN HELD @ever-co/app-spec 0.9.0')]);
  expect(warnings[0]).toContain('no consumer imports the npm half yet');
  expect(warnings[0]).toContain('(still no published version; published: none; tags: none)');
  // The note beside the failure is kept: a hold records the decision, it does not hide the state.
  expect(notes).toEqual([expect.stringContaining('unreleased @ever-co/app-spec 0.9.0: no publication and no tag names it')]);
});

// A hold that names an older version must not cover the version the manifest really carries.
test('a hold names one version, so it says nothing about the version the manifest carries', () => {
  const { failures, warnings, notes } = compareReleases({
    rev: 'HEAD', origin: 'primitives',
    units: [npm('@ever-co/app-spec', '0.9.1')], tags: [], published: [],
    held: [{ name: '@ever-co/app-spec', version: '0.9.0', reason: 'held back while the app shell settles' }],
    read: source({ HEAD: { '@ever-co/app-spec': '0.9.1' } }),
  });
  expect(failures).toEqual([expect.stringContaining('FAIL UNRELEASED @ever-co/app-spec 0.9.1')]);
  expect(warnings).toEqual([]);
  expect(notes).toContainEqual(expect.stringContaining(
    'inert hold @ever-co/app-spec 0.9.0: the manifest of @ever-co/app-spec here carries 0.9.1 instead'));
});

// The held half is silenced because its release record is missing; the published half is not, because
// the registry really does publish it and still wants the tag that names it.
test('a hold never excuses a published version whose tag is missing, anchored wrong, or contradicted', () => {
  const units = [npm('@ever-co/app-spec', '0.9.0'), crate('ever-app-spec', '0.9.0')];
  const held = [
    { name: '@ever-co/app-spec', version: '0.9.0', reason: 'npm half held while the app shell settles' },
    { name: 'ever-app-spec', version: '0.9.0', reason: 'private crate; its tag is its release record' },
  ];
  const reads = extra => source({
    HEAD: { '@ever-co/app-spec': '0.9.0', 'ever-app-spec': '0.9.0' },
    [ 'b'.repeat(40) ]: { '@ever-co/app-spec': '0.9.0', 'ever-app-spec': '0.9.0' },
    ...extra,
  });
  const published = [publication('@ever-co/app-spec', '0.9.0', 'b'.repeat(40))];
  const missingTag = compareReleases({
    rev: 'HEAD', origin: 'primitives', units, tags: [], published, held, read: reads({}),
  });
  expect(missingTag.failures).toEqual([expect.stringContaining('FAIL UNTAGGED @ever-co/app-spec 0.9.0')]);
  expect(missingTag.failures[0]).toContain('expected tag ever-app-spec-v0.9.0');
  // The publication spent the hold on the package half; the crate half is still held and still warns.
  expect(missingTag.warnings).toEqual([
    expect.stringContaining('WARN HELD-SPENT @ever-co/app-spec 0.9.0 is published'),
    expect.stringContaining('WARN HELD ever-app-spec 0.9.0'),
  ]);

  const badAnchor = compareReleases({
    rev: 'HEAD', origin: 'primitives', units, tags: [], published, held,
    read: source({
      HEAD: { '@ever-co/app-spec': '0.9.0', 'ever-app-spec': '0.9.0' },
      [ 'b'.repeat(40) ]: { '@ever-co/app-spec': '0.8.0', 'ever-app-spec': '0.8.0' },
    }),
  });
  expect(badAnchor.failures).toContainEqual(expect.stringContaining(
    'FAIL ANCHOR @ever-co/app-spec: published 0.9.0 but modules ' + 'b'.repeat(8) + ' carries 0.8.0'));

  const contradictedTag = compareReleases({
    rev: 'HEAD', origin: 'primitives', units, published, held,
    tags: [tag('ever-app-spec', '0.9.0', 'c'.repeat(40))],
    read: source({
      HEAD: { '@ever-co/app-spec': '0.9.0', 'ever-app-spec': '0.9.0' },
      [ 'b'.repeat(40) ]: { '@ever-co/app-spec': '0.9.0', 'ever-app-spec': '0.9.0' },
      [ 'c'.repeat(40) ]: { '@ever-co/app-spec': '0.8.0', 'ever-app-spec': '0.8.0' },
    }),
  });
  expect(contradictedTag.failures).toContainEqual(
    expect.stringContaining('FAIL TAG-VERSION ever-app-spec-v0.9.0: the tag names 0.9.0 but the tagged @ever-co/app-spec says 0.8.0'));

  // A hold is not a publication: a release input pinned to a held version is still refused, whether
  // nothing was ever published for it or the published digest is not the one the workspace stages.
  const pinnedHeld = { name: '@ever-co/app-spec', version: '0.9.0', integrity: 'sha512-staged==' };
  expect(checkPins([pinnedHeld], [])).toEqual([
    expect.stringContaining('FAIL PIN @ever-co/app-spec@0.9.0 is a release input'),
  ]);
  expect(checkPins([pinnedHeld], published)).toEqual([
    expect.stringContaining('FAIL PIN @ever-co/app-spec@0.9.0: the release input says sha512-staged=='),
  ]);
});

// The same version once it is released: named by the crate's tag and by a publication of the package.
test('a version named by both a tag and a publication produces no failure', () => {
  const released = compareReleases({
    rev: 'HEAD', origin: 'modules',
    units: [npm('@ever-co/registry', '0.1.0'), crate('ever-module-registry', '0.1.0')],
    tags: [tag('ever-module-registry', '0.1.0', 'a'.repeat(40))],
    published: [publication('@ever-co/registry', '0.1.0', 'a'.repeat(40))],
    read: source({
      HEAD: { '@ever-co/registry': '0.1.0', 'ever-module-registry': '0.1.0' },
      [ 'a'.repeat(40) ]: { '@ever-co/registry': '0.1.0', 'ever-module-registry': '0.1.0' },
    }),
  });
  expect(released.failures).toEqual([]);
  expect(released.warnings).toEqual([]);
  expect(released.notes).toEqual([]);
});

test('a manifest ahead of every tag and publication is a failure, naming the tag it lacks', () => {
  const { failures } = compareReleases({
    rev: 'HEAD', origin: 'primitives',
    units: [npm('@ever-co/money', '0.1.2'), crate('ever-money', '0.1.2')],
    tags: [tag('ever-money', '0.1.1', 'b'.repeat(40))],
    published: [publication('@ever-co/money', '0.1.1', 'b'.repeat(40))],
    read: source({
      HEAD: { '@ever-co/money': '0.1.2', 'ever-money': '0.1.2' },
      [ 'b'.repeat(40) ]: { '@ever-co/money': '0.1.1', 'ever-money': '0.1.1' },
    }),
  });
  expect(failures).toHaveLength(2);
  expect(failures[0]).toContain('FAIL UNRELEASED @ever-co/money 0.1.2');
  expect(failures[0]).toContain('has no tag ever-money-v0.1.2 and no published version');
  expect(failures[0]).toContain('published: 0.1.1; tags: 0.1.1');
  expect(failures[1]).toContain('FAIL UNRELEASED ever-money 0.1.2');
  expect(failures[1]).toContain('has no tag ever-money-v0.1.2 (published: 0.1.1; tags: 0.1.1)');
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

// The same package with no crate twin, published from a commit that does not carry that version: the
// anchor rule that already fires for a twin-bearing package has to name it here too.
test('a publication of a package with no crate twin is anchored at the commit that carries it', () => {
  const units = [npm('@ever-co/nestjs-orm', '0.1.1')];
  const published = [publication('@ever-co/nestjs-orm', '0.1.1', 'a'.repeat(40))];
  const staleCommit = compareReleases({
    rev: 'HEAD', origin: 'modules', units, tags: [], published,
    read: source({ HEAD: { '@ever-co/nestjs-orm': '0.1.1' }, [ 'a'.repeat(40) ]: { '@ever-co/nestjs-orm': '0.1.0' } }),
  });
  expect(staleCommit.failures).toEqual([expect.stringContaining(
    'FAIL ANCHOR @ever-co/nestjs-orm: published 0.1.1 but modules ' + 'a'.repeat(8) + ' carries 0.1.0')]);
  const missingPackage = compareReleases({
    rev: 'HEAD', origin: 'modules', units, tags: [], published,
    read: source({ HEAD: { '@ever-co/nestjs-orm': '0.1.1' } }),
  });
  expect(missingPackage.failures).toEqual([expect.stringContaining(
    'FAIL ANCHOR @ever-co/nestjs-orm 0.1.1: modules ' + 'a'.repeat(40) + ' does not contain that package')]);
});

test('the release manifest is refused when a pinned version or its digest is not published', () => {
  const published = [publication('@ever-co/money', '0.1.1', 'b'.repeat(40), 'sha512-realDigest==')];
  expect(checkPins([{ name: '@ever-co/money', version: '0.1.1', integrity: 'sha512-realDigest==' }], published)).toEqual([]);
  expect(checkPins([{ name: '@ever-co/money', version: '0.1.1', integrity: 'sha512-otherDigest==' }], published))
    .toEqual([expect.stringContaining('FAIL PIN @ever-co/money@0.1.1: the release input says sha512-otherDigest==')]);
  expect(checkPins([{ name: '@ever-co/money', version: '0.1.2', integrity: 'sha512-realDigest==' }], published))
    .toEqual([expect.stringContaining('FAIL PIN @ever-co/money@0.1.2 is a release input')]);
});

const pinnedManifest = [
  { name: '@ever-co/money', version: '0.1.1', integrity: 'sha512-staged==', file: 'money-0.1.1.tgz' },
];

/** The shape pnpm writes for a private tarball: one packages entry with a resolution, one snapshot. */
const lockFile = integrity => [
  "lockfileVersion: '9.0'",
  '',
  'importers:',
  '',
  '  packages/money:',
  '    dependencies:',
  "      '@ever-co/money':",
  '        specifier: file:../../.artifacts/money-0.1.1.tgz',
  '        version: file:.artifacts/money-0.1.1.tgz',
  '',
  'packages:',
  '',
  "  '@ever-co/money@file:.artifacts/money-0.1.1.tgz':",
  '    resolution: {integrity: ' + integrity + ', tarball: file:.artifacts/money-0.1.1.tgz}',
  '    version: 0.1.1',
  '',
  'snapshots:',
  '',
  "  '@ever-co/money@file:.artifacts/money-0.1.1.tgz': {}",
].join('\n');

test('the lockfile has to install the archive the release manifest stages, with the digest it declares', () => {
  expect(checkLockfile(pinnedManifest, lockFile('sha512-staged=='), 'pnpm-lock.yaml')).toEqual([]);
  expect(checkLockfile(pinnedManifest, lockFile('sha512-elsewhere=='), 'pnpm-lock.yaml')).toEqual([
    expect.stringContaining('FAIL PIN @ever-co/money@0.1.1: the release input says sha512-staged==… ' +
      'and pnpm-lock.yaml says sha512-elsewhere==…'),
  ]);
  expect(checkLockfile([{ ...pinnedManifest[0], version: '0.1.2', file: 'money-0.1.2.tgz' }],
    lockFile('sha512-staged=='), 'pnpm-lock.yaml')).toEqual([
    expect.stringContaining('FAIL PIN @ever-co/money@0.1.2: pnpm-lock.yaml installs no money-0.1.2.tgz'),
  ]);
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
  expect(parseSnapshot(JSON.stringify({ publications: [good] }), 'snapshot.json'))
    .toEqual({ publications: [good], excluded: [], held: [] });
  for (const edit of [{ version: '^0.1.1' }, { integrity: undefined }, { integrity: 'md5-nope' },
    { source: { repo: 'primitives', commit: 'not-a-commit' } }, { name: 'money' }]) {
    expect(() => parseSnapshot(JSON.stringify({ publications: [{ ...good, ...edit }] }), 'snapshot.json'))
      .toThrow(/malformed publication/);
  }
  expect(() => parseSnapshot(JSON.stringify({ publications: 'nope' }), 'snapshot.json')).toThrow(/publications array/);
  expect(() => parseSnapshot(JSON.stringify({ publications: [good], excluded: '@ever-co/money@0.1.0' }), 'snapshot.json'))
    .toThrow(/excluded to be an array/);
  expect(() => parseSnapshot(JSON.stringify({ publications: [good], excluded: ['money@0.1.0'] }), 'snapshot.json'))
    .toThrow(/malformed excluded version/);
  const withExcluded = JSON.stringify({ publications: [good], excluded: ['@ever-co/money@0.1.0'] });
  expect(parseSnapshot(withExcluded, 'snapshot.json'))
    .toEqual({ publications: [good], excluded: [{ name: '@ever-co/money', version: '0.1.0' }], held: [] });
  // A hold is a decision about one published-or-not version, so it has to name that version and say why.
  const withHeld = JSON.stringify({ publications: [good], held: [
    { name: '@ever-co/money', version: '0.1.1', reason: 'no consumer imports it' },
    { name: 'ever-money', version: '0.1.1', reason: 'private crate; its tag is its release record' },
  ] });
  expect(parseSnapshot(withHeld, 'snapshot.json')).toEqual({
    publications: [good], excluded: [], held: [
      { name: '@ever-co/money', version: '0.1.1', reason: 'no consumer imports it' },
      { name: 'ever-money', version: '0.1.1', reason: 'private crate; its tag is its release record' },
    ],
  });
  for (const entry of [{ name: '@ever-co/money', version: '0.1.1' }, '@ever-co/money@0.1.1',
    { name: 'money', version: '0.1.1', reason: 'no scope' }, { name: '@ever-co/money', version: '^0.1.1', reason: 'a range' },
    { name: '@ever-co/money', version: '0.1', reason: 'not a version' }, { name: '@ever-co/money', version: '0.1.1', reason: '   ' }]) {
    expect(() => parseSnapshot(JSON.stringify({ publications: [good], held: [entry] }), 'snapshot.json'))
      .toThrow(/malformed held version/);
  }
  expect(() => parseSnapshot(JSON.stringify({ publications: [good], held: '@ever-co/money@0.1.1' }), 'snapshot.json'))
    .toThrow(/held to be an array/);
  expect(() => parseSnapshot('{', 'snapshot.json')).toThrow(/readable JSON/);
  expect(parseExpect('@ever-co/money@0.1.1')).toEqual({ name: '@ever-co/money', version: '0.1.1', integrity: null, source: null });
  for (const entry of ['ever-money@0.1.1', '@ever-co/money', '@ever-co/money@latest', '@ever-co/money@0.1']) {
    expect(() => parseExpect(entry)).toThrow(/--expect wants/);
  }
});

const git = (root, ...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });

/**
 * A checkout with one package, its crate twin, a tag and a published record. `pins: true` adds the two
 * files a workspace uses a private primitive through: the release manifest and the lockfile entry.
 */
function fixture({ pins = false } = {}) {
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
  if (pins) {
    write('tools/release-inputs.mjs', "export const releases = Object.freeze([\n" +
      "  { name: '@ever-co/demo', version: '0.1.0', integrity: 'sha512-fixture==', file: 'demo-0.1.0.tgz' },\n" +
      "].map(Object.freeze));\n");
    write('pnpm-lock.yaml', "lockfileVersion: '9.0'\n\npackages:\n\n" +
      "  '@ever-co/demo@file:.artifacts/demo-0.1.0.tgz':\n" +
      "    resolution: {integrity: sha512-fixture==, tarball: file:.artifacts/demo-0.1.0.tgz}\n" +
      "    version: 0.1.0\n");
  }
  commit('add', '-A');
  commit('commit', '-q', '-m', 'demo 0.1.0');
  const head = commit('rev-parse', 'HEAD');
  write('published.json', JSON.stringify({
    publications: [{ name: '@ever-co/demo', version: '0.1.0', integrity: 'sha512-fixture==',
      source: { repo: 'gate-fixture', commit: head } }],
  }));
  commit('tag', '-a', 'ever-demo-v0.1.0', head, '-m', 'fixture demo 0.1.0');
  const gate = (args = []) => {
    const run = spawnSync(process.execPath, [join(__dirname, 'release-gate.mjs'), '--repo', root,
      '--published', join(root, 'published.json'), ...args], { encoding: 'utf8' });
    return { status: run.status, out: run.stdout + run.stderr };
  };
  return { root, head, gate, commit, write };
}

test('the gate exits 0 when tag, manifest and published version agree, and names a publish with no tag', () => {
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
  expect(drifted.out).toContain('FAIL UNRELEASED ever-demo 0.2.0');
  expect(drifted.out).toContain('2 failure(s)');
});

test('a tag left behind by a bumped manifest is refused against the tagged source', () => {
  const { root, gate, commit, write } = fixture();
  write('packages/demo/package.json', JSON.stringify({ name: '@ever-co/demo', version: '0.2.0' }));
  write('crates/demo/Cargo.toml', '[package]\nname = "ever-demo"\nversion = "0.2.0"\n');
  commit('commit', '-q', '-am', 'demo 0.2.0');
  const head = commit('rev-parse', 'HEAD');
  commit('tag', '-a', 'ever-demo-v0.1.1', head, '-m', 'demo 0.1.1');
  const published = JSON.parse(readFileSync(join(root, 'published.json'), 'utf8'));
  published.publications.push({ name: '@ever-co/demo', version: '0.1.1', integrity: 'sha512-fixture==',
    source: { repo: 'gate-fixture', commit: head } });
  write('published.json', JSON.stringify(published));

  const stale = gate();
  expect(stale.status).toBe(1);
  expect(stale.out).toContain('FAIL TAG-VERSION ever-demo-v0.1.1');
  expect(stale.out).toContain('the tagged @ever-co/demo says 0.2.0');
  expect(stale.out).toContain('FAIL ANCHOR @ever-co/demo: published 0.1.1');
  expect(stale.out).toContain('carries 0.2.0');
  expect(stale.out).toContain('FAIL UNRELEASED @ever-co/demo 0.2.0');
});

test('a lockfile that installs another archive than the release manifest stages is refused', () => {
  const { root, gate, commit, write } = fixture({ pins: true });
  const clean = gate();
  expect(clean.status).toBe(0);
  expect(clean.out).toContain('0 failure(s)');

  const staged = readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8');
  write('pnpm-lock.yaml', staged.replace('integrity: sha512-fixture==', 'integrity: sha512-swapped=='));
  const uncommitted = gate();
  expect(uncommitted.status).toBe(0);
  expect(uncommitted.out).toContain('0 failure(s)');

  commit('commit', '-q', '-am', 'point the pinned archive at another digest');
  const caught = gate();
  expect(caught.status).toBe(1);
  expect(caught.out).toContain('FAIL PIN @ever-co/demo@0.1.0: the release input says sha512-fixture==… ' +
    'and pnpm-lock.yaml says sha512-swapped==…');
  expect(caught.out).toContain('1 failure(s)');
});

test('the release inputs a gate compares come from the gated revision, not from the working tree', () => {
  const { root, head, gate, commit, write } = fixture({ pins: true });
  write('tools/release-inputs.mjs', "export const releases = Object.freeze([\n" +
    "  { name: '@ever-co/demo', version: '0.1.0', integrity: 'sha512-different==', file: 'demo-0.1.0.tgz' },\n" +
    "].map(Object.freeze));\n");
  const uncommitted = gate();
  expect(uncommitted.status).toBe(0);

  commit('commit', '-q', '-am', 'repin the primitive to a digest nothing published');
  const caught = gate();
  expect(caught.status).toBe(1);
  expect(caught.out).toContain('FAIL PIN @ever-co/demo@0.1.0: the release input says sha512-different==… ' +
    'and the published package says sha512-fixture==…');
  expect(caught.out).toContain('FAIL PIN @ever-co/demo@0.1.0: the release input says sha512-different==… ' +
    'and pnpm-lock.yaml says sha512-fixture==…');
  expect(caught.out).toContain('2 failure(s)');

  // Same checkout, other revision: the pins and the lockfile move with --rev like the manifests do.
  const previous = gate(['--rev', head]);
  expect(previous.status).toBe(0);
  expect(previous.out).toContain('0 failure(s)');
});

test('live refresh checks external pins, retains provenance and writes only on success', () => {
  const { root, head, commit, write } = fixture({ pins: true });
  const pinned = readFileSync(join(root, 'tools/release-inputs.mjs'), 'utf8');
  const lock = readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8');
  write('tools/release-inputs.mjs', pinned.replaceAll('demo', 'external'));
  write('pnpm-lock.yaml', lock.replaceAll('demo', 'external'));
  const baseline = JSON.parse(readFileSync(join(root, 'published.json'), 'utf8'));
  baseline.excluded = ['@ever-co/demo@0.0.1'];
  baseline.held = [{ name: '@ever-co/demo', version: '0.0.1', reason: 'nothing imports this version' }];
  write('tools/release-registry.json', JSON.stringify(baseline));
  commit('add', '-A');
  commit('commit', '-q', '-m', 'consume external release');
  // Exercise the real CLI without opening a socket or reading a registry credential.
  write('registry.mjs', [
    'import assert from "node:assert/strict";',
    'globalThis.fetch = async (url, options) => {',
    '  assert.equal(options.headers.authorization, "Bearer fixture");',
    '  const name = decodeURIComponent(new URL(url).pathname.slice(1));',
    '  assert(["@ever-co/demo", "@ever-co/external"].includes(name));',
    '  const external = name === "@ever-co/external";',
    '  const integrity = external ? process.env.TEST_DIGEST : "sha512-fixture==";',
    '  const versions = { "0.1.0": { dist: { integrity } } };',
    '  if (!external) versions["0.0.1"] = { dist: { integrity: "sha512-old==" } };',
    '  return Response.json({ name, versions });',
    '};',
  ].join('\n'));
  const output = join(root, 'out.json');
  const live = digest => spawnSync(process.execPath, [
    '--import', require('node:url').pathToFileURL(join(root, 'registry.mjs')).href,
    join(__dirname, 'release-gate.mjs'), '--repo', root,
    '--registry', 'https://registry.invalid', '--write', output,
  ], { encoding: 'utf8', env: { ...process.env, EVER_NPM_TOKEN: 'fixture', TEST_DIGEST: digest } });
  const good = live('sha512-fixture==');
  expect(good.stdout + good.stderr).toContain('0 failure(s)');
  expect(good.status).toBe(0);
  const saved = readFileSync(output, 'utf8');
  const snapshot = parseSnapshot(saved, 'out.json');
  expect(snapshot.publications).toContainEqual({
    name: '@ever-co/demo', version: '0.1.0', integrity: 'sha512-fixture==',
    source: { repo: 'gate-fixture', commit: head },
  });
  expect(snapshot.publications).toContainEqual(expect.objectContaining({ name: '@ever-co/external' }));
  expect(snapshot.excluded).toEqual([{ name: '@ever-co/demo', version: '0.0.1' }]);
  // A refresh of the published set is not a decision about holds: they travel to the file the next run reads.
  expect(snapshot.held).toEqual([{ name: '@ever-co/demo', version: '0.0.1', reason: 'nothing imports this version' }]);

  const drift = live('sha512-swapped==');
  expect(drift.status).toBe(1);
  expect(drift.stderr).toContain('FAIL PIN @ever-co/external@0.1.0');
  expect(readFileSync(output, 'utf8')).toBe(saved);
  const incomplete = live('');
  expect(incomplete.status).toBe(2);
  expect(incomplete.stderr).toContain('integrity');
  expect(readFileSync(output, 'utf8')).toBe(saved);
}, 90000);
// End to end on a real checkout: the hold is what turns an unreleased manifest version into a warning,
// it speaks only for the name and version it lists, and it stops silencing the moment the version is out.
test('a held version passes the gate, and a hold says nothing about a unit it does not name', () => {
  const { root, gate, commit, write } = fixture();
  const save = held => {
    const snapshot = JSON.parse(readFileSync(join(root, 'published.json'), 'utf8'));
    snapshot.held = held;
    write('published.json', JSON.stringify(snapshot));
  };
  const publishedAt = () => commit('rev-parse', 'HEAD');

  write('packages/demo/package.json', JSON.stringify({ name: '@ever-co/demo', version: '0.3.0' }));
  write('crates/demo/Cargo.toml', '[package]\nname = "ever-demo"\nversion = "0.3.0"\n');
  commit('commit', '-q', '-am', 'demo 0.3.0, tagged nowhere and published nowhere');
  const before = gate();
  expect(before.status).toBe(1);
  expect(before.out).toContain('FAIL UNRELEASED @ever-co/demo 0.3.0');
  expect(before.out).toContain('FAIL UNRELEASED ever-demo 0.3.0');
  expect(before.out).toContain('2 failure(s), 0 warning(s)');

  // Only the package half is held, so the crate half still fails: a hold cannot cover a kit silently.
  save([{ name: '@ever-co/demo', version: '0.3.0', reason: 'nothing imports the npm half yet' }]);
  const half = gate();
  expect(half.status).toBe(1);
  expect(half.out).toContain('WARN HELD @ever-co/demo 0.3.0');
  expect(half.out).toContain('nothing imports the npm half yet');
  expect(half.out).toContain('FAIL UNRELEASED ever-demo 0.3.0');
  expect(half.out).toContain('1 failure(s), 1 warning(s)');

  // Both halves held: the gate exits 0 with the two decisions printed as warnings.
  save([
    { name: '@ever-co/demo', version: '0.3.0', reason: 'nothing imports the npm half yet' },
    { name: 'ever-demo', version: '0.3.0', reason: 'private crate; its tag is its release record' },
  ]);
  const held = gate();
  expect(held.status).toBe(0);
  expect(held.out).toContain('WARN HELD ever-demo 0.3.0 is the manifest at HEAD');
  expect(held.out).toContain('private crate; its tag is its release record');
  expect(held.out).toContain('0 failure(s), 2 warning(s)');

  // An unrelated unreleased unit is untouched by a hold that is not about it.
  write('packages/other/package.json', JSON.stringify({ name: '@ever-co/other', version: '0.1.0' }));
  commit('add', '-A');
  commit('commit', '-q', '-m', 'other 0.1.0, tagged nowhere and published nowhere');
  const unrelated = gate();
  expect(unrelated.status).toBe(1);
  expect(unrelated.out).toContain('FAIL UNRELEASED @ever-co/other 0.1.0');
  expect(unrelated.out).toContain('1 failure(s), 2 warning(s)');

  // Publish 0.3.0 while both holds stay in the list: the hold no longer silences anything for the
  // package half, and the tag the publication wants is still refused.
  const snapshot = JSON.parse(readFileSync(join(root, 'published.json'), 'utf8'));
  snapshot.publications.push({
    name: '@ever-co/demo', version: '0.3.0', integrity: 'sha512-fixture==',
    source: { repo: 'gate-fixture', commit: publishedAt() },
  });
  write('published.json', JSON.stringify(snapshot));
  const released = gate();
  expect(released.status).toBe(1);
  expect(released.out).toContain('WARN HELD-SPENT @ever-co/demo 0.3.0 is published');
  expect(released.out).toContain('FAIL UNTAGGED @ever-co/demo 0.3.0');
  expect(released.out).not.toContain('FAIL UNRELEASED @ever-co/demo 0.3.0');
  expect(released.out).toContain('2 failure(s), 2 warning(s)');
});
