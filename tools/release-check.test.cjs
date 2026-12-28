// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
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
