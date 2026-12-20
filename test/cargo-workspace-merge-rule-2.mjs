// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
// Merge rule: a kit may not be added on one side of this workspace only.
//
// Cargo.toml [workspace] members and the folders under packages/ are two lists that nothing keeps in step.
// A kit added on one side only is skipped silently: cargo builds exactly the members named in the table and
// never reports that crates/<kit> is missing from it, and pnpm installs only what pnpm-workspace.yaml
// covers. tools/catalog.mjs reads the crates it is given, tools/release-gate.mjs compares each unit with its
// own tag and publication, and neither one compares the two sides, so this test does.
//
// Run: node test/cargo-workspace-merge-rule-2.mjs   (wired into `pnpm check`)
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const read = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');

/**
 * Kit-name mapping, read from the repository, not invented here:
 * - tools/catalog.mjs names the TypeScript twin of every crate (`const adapter = name ===
 *   'repository-sea-orm'; const twins = adapter ? ['typeorm', 'mikro-orm'] : [name === 'registry' ?
 *   'module' : name];`) and requires the crate directory to be `crates/<name>` after dropping the
 *   `ever-module-` prefix, so the two renames below are the only ones the repository states.
 * - tools/release-gate.mjs `twinOf()` states the general naming rule: a package's kit slug is its scoped name
 *   without the `nestjs` affixes, and its crate is `ever-<slug>` or `ever-module-<slug>`.
 * - `feat/catalog-rust-service` (`7a9bdf962`) is the third case: the crate `catalog` pairs with the package
 *   directory `packages/catalog` (`@ever-co/catalog-nestjs`), which the affix rule already gives.
 */
const RENAMED_KITS = new Map([
  ['module', 'registry'],
  ['typeorm', 'repository-sea-orm'],
  ['mikro-orm', 'repository-sea-orm'],
]);

/**
 * Kits the repository already allows to exist on one side only, so the rule refuses them by name instead of
 * refusing the whole direction.
 *
 * RUST_ONLY_KITS: ADR-008 (homelab `projects/ever-primitives/build/adr/008-rust-modules.md`) says "A Rust-only
 * package has its own integration evidence", and `tools/release-check.mjs` holds every crate back from
 * crates.io until the public launch, so a crate with no npm twin is a decision somebody has to write here.
 * No module crate is in that position on `origin/develop 21cd119`; the only Rust-only kit in the program is
 * `ever-lease`, and that lives in ever-co/primitives, not here.
 */
const RUST_ONLY_KITS = new Set([]);

/**
 * TYPESCRIPT_ONLY_KITS: every `packages/` kit with no `crates/` counterpart, measured at `origin/develop
 * 21cd119` (14 package directories, 6 crates). Each entry says where the Rust half of that kit is, so a new
 * package has to join this list with a reason or grow a crate.
 */
const TYPESCRIPT_ONLY_KITS = new Map([
  ['catalog', 'host binding over @ever-co/catalog-publication; its Rust crate is ever-co/primitives ' +
    'crates/catalog-publication, and the modules crate is on branch feat/catalog-rust-service, not on develop'],
  ['http', 'NestJS error translation and request decoding: host plumbing with no portable vectors in spec/ ' +
    'and no crate in either repository'],
  ['money', 'host binding over @ever-co/money; its Rust crate is ever-co/primitives crates/money'],
  ['orm', 'NestJS transaction, SQLite coordination and outbox host: no portable vectors in spec/ and no crate ' +
    'in either repository'],
  ['query', 'host binding over @ever-co/query; its Rust crate is ever-co/primitives crates/query, and ' +
    'spec/query carries the portable vectors'],
  ['tenancy', 'NestJS scoped-equality guard: host plumbing with no portable vectors in spec/ and no crate in ' +
    'either repository'],
  ['testing', 'NestJS schema comparison for integration tests: host plumbing with no portable vectors in ' +
    'spec/ and no crate in either repository'],
]);

const IGNORED_DIRECTORIES = new Set(['.git', 'dist', 'node_modules', 'target']);

function kitDirectories(root) {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !IGNORED_DIRECTORIES.has(entry.name))
    .map(entry => root + '/' + entry.name)
    .sort((a, b) => a.localeCompare(b, 'en'));
}

const quoted = text => [...text.matchAll(/"([^"]*)"/g)].map(match => match[1]);

/** `[workspace] members` and `exclude` from the root Cargo.toml, arrays continued across lines. */
function workspaceLists(text, file) {
  const lists = new Map();
  let section = '';
  let open = null;
  for (const raw of read(file).split('\n')) {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (!line) continue;
    if (open) {
      open.items.push(...quoted(line));
      if (line.includes(']')) {
        lists.set(open.key, open.items);
        open = null;
      }
      continue;
    }
    const table = line.match(/^\[([^\]]+)\]$/);
    if (table) {
      section = table[1].trim();
      continue;
    }
    if (section !== 'workspace') continue;
    const assignment = line.match(/^(members|exclude)\s*=\s*(.*)$/);
    if (!assignment) continue;
    const [, key, rest] = assignment;
    if (rest.includes(']')) lists.set(key, quoted(rest));
    else open = { key, items: quoted(rest) };
  }
  if (open) throw new Error('Unterminated ' + open.key + ' array in ' + file);
  if (!lists.has('members')) throw new Error('Missing [workspace] members in ' + file);
  return { members: lists.get('members'), exclude: lists.get('exclude') ?? [] };
}

/** `[package] name` and `version` of one crate manifest, the same fields tools/release-gate.mjs reads. */
function crateManifest(dir) {
  const fields = {};
  let inPackage = false;
  for (const raw of read(dir + '/Cargo.toml').split('\n')) {
    const line = raw.replace(/\/\/.*$/, '').trim();
    const table = line.match(/^\[([^\]]+)\]$/);
    if (table) {
      inPackage = table[1].trim() === 'package';
      continue;
    }
    if (!inPackage) continue;
    const field = line.match(/^(name|version)\s*=\s*"([^"]*)"/);
    if (field) fields[field[1]] = field[2];
  }
  if (!fields.name || !fields.version) throw new Error('Missing [package] name or version in ' + dir);
  return fields;
}

/** `packages:` list of pnpm-workspace.yaml. */
function workspaceGlobs(text) {
  const globs = [];
  let inPackages = false;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/#.*/, '');
    if (/^packages:\s*$/.test(line.trim()) && line.startsWith('packages:')) {
      inPackages = true;
      continue;
    }
    if (!inPackages) continue;
    const item = line.match(/^\s+-\s*(.+?)\s*$/);
    if (item) globs.push(item[1]);
    else if (line.trim() && !line.startsWith(' ')) inPackages = false;
  }
  if (!globs.length) throw new Error('Missing packages: list in pnpm-workspace.yaml');
  return globs;
}

const toRegExp = pattern => new RegExp('^' + pattern
  .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
  .replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*') + '$');

const baseName = dir => dir.slice(dir.lastIndexOf('/') + 1);
const slugOfPackage = dir => baseName(dir).replace(/^-?nestjs-/, '').replace(/-nestjs$/, '');
const kitOfPackage = dir => RENAMED_KITS.get(slugOfPackage(dir)) ?? slugOfPackage(dir);

const failures = [];
const members = [];
const excluded = new Set();
{
  const table = workspaceLists(read('Cargo.toml'), 'Cargo.toml');
  for (const entry of table.members) {
    if (entry.includes('*')) {
      const pattern = toRegExp(entry);
      const matched = kitDirectories('crates').filter(dir => pattern.test(dir));
      if (!matched.length) failures.push('FAIL MEMBER ' + entry + ' names no crate directory');
      members.push(...matched);
    } else members.push(entry);
  }
  for (const entry of table.exclude) excluded.add(entry);
}

// 1. Cargo.toml members and the crates/ directories are one set, both ways.
const crateDirs = kitDirectories('crates');
for (const member of members) {
  if (!existsSync(member + '/Cargo.toml')) {
    failures.push('FAIL MEMBER ' + member + ' is listed in Cargo.toml [workspace] members but the directory ' +
      'has no Cargo.toml');
  }
}
for (const dir of crateDirs) {
  if (excluded.has(dir)) {
    failures.push('FAIL EXCLUDED ' + dir + ' exists under crates/ but Cargo.toml [workspace] exclude drops it, ' +
      'so cargo skips it silently');
  }
  if (!members.includes(dir)) {
    failures.push('FAIL UNLISTED ' + dir + ' is a crate directory missing from Cargo.toml [workspace] members: ' +
      'cargo builds, lints and tests the workspace without ever opening it');
  }
}

// 2. Each crate keeps the name the mapping is written against: crates/<kit> holds ever-module-<kit>.
for (const dir of crateDirs) {
  const name = crateManifest(dir).name;
  if (name !== 'ever-module-' + baseName(dir)) {
    failures.push('FAIL NAME ' + dir + ' declares crate ' + name + ', the rule reads kit names as ' +
      'ever-module-' + baseName(dir) + ' (tools/catalog.mjs)');
  }
}

// 3. Every packages/ directory is inside pnpm-workspace.yaml, and every entry names a directory.
const packageDirs = kitDirectories('packages').filter(dir => existsSync(dir + '/package.json'));
const globs = workspaceGlobs(read('pnpm-workspace.yaml'));
for (const dir of packageDirs) {
  if (!globs.some(glob => toRegExp(glob).test(dir))) {
    failures.push('FAIL UNLISTED ' + dir + ' is a package directory no pnpm-workspace.yaml entry covers: ' +
      'pnpm installs and tests the workspace without it');
  }
}
for (const glob of globs) {
  if (!packageDirs.some(dir => toRegExp(glob).test(dir))) {
    failures.push('FAIL GLOB pnpm-workspace.yaml entry ' + glob + ' names no package directory');
  }
}

// 4. Kit pairing both ways: every crate has its twin package directory (or is a declared Rust-only kit), and
//    every package directory names a crate that cargo actually builds (or is a declared TypeScript-only kit).
const twinPackages = new Map(crateDirs.map(dir => [baseName(dir), []]));
for (const dir of packageDirs) {
  const kit = kitOfPackage(dir);
  if (twinPackages.has(kit)) twinPackages.get(kit).push(dir);
  else if (!TYPESCRIPT_ONLY_KITS.has(kit)) {
    failures.push('FAIL UNPAIRED ' + dir + ' is kit ' + kit + ' with no crates/' + kit + ' and no entry in ' +
      'TYPESCRIPT_ONLY_KITS: ' + (TYPESCRIPT_ONLY_KITS.size ? 'add the crate or say why the kit is ' +
        'TypeScript-only' : 'add the crate or name the kit in TYPESCRIPT_ONLY_KITS'));
  }
}
for (const [kit, twins] of twinPackages) {
  if (twins.length) continue;
  if (RUST_ONLY_KITS.has(kit)) continue;
  failures.push('FAIL UNPAIRED crates/' + kit + ' has no packages/ twin kit and no entry in RUST_ONLY_KITS ' +
    '(the twin rule in tools/catalog.mjs needs packages/nestjs-' + kit + ', packages/catalog or a declared ' +
    'rename in RENAMED_KITS)');
}

// 5. A paired kit carries one version on both sides, the assertion tools/catalog.mjs makes for the catalogue.
for (const [kit, twins] of twinPackages) {
  if (!twins.length) continue;
  const version = crateManifest('crates/' + kit).version;
  for (const dir of twins) {
    const manifest = JSON.parse(read(dir + '/package.json'));
    if (manifest.version !== version) {
      failures.push('FAIL VERSION ' + dir + ' ' + manifest.version + ' and crates/' + kit + ' ' + version +
        ' are one kit and must carry one version');
    }
  }
}

// 6. A portable contract in spec/ is shared by both builds, so it cannot exist for one side only.
for (const dir of kitDirectories('spec')) {
  const kit = baseName(dir);
  if (!crateDirs.some(crate => baseName(crate) === kit) && !TYPESCRIPT_ONLY_KITS.has(kit)) {
    failures.push('FAIL UNPAIRED ' + dir + ' is a portable contract kit with no crates/' + kit + ' and no entry ' +
      'in TYPESCRIPT_ONLY_KITS, so the Rust build skips the vectors it documents');
  }
}

// Every declared exception is still a real kit on the side it excuses, so the lists cannot outlive it.
for (const kit of TYPESCRIPT_ONLY_KITS.keys()) {
  if (!packageDirs.some(dir => kitOfPackage(dir) === kit)) {
    failures.push('FAIL STALE TYPESCRIPT_ONLY_KITS names ' + kit + ', which no packages/ directory is kit of; ' +
      'remove the entry or restore the kit');
  }
  if (crateDirs.some(crate => baseName(crate) === kit)) {
    failures.push('FAIL STALE TYPESCRIPT_ONLY_KITS names ' + kit + ', which now has crates/' + kit + ': the kit ' +
      'is paired on both sides, so drop the entry from the list');
  }
}
for (const kit of RUST_ONLY_KITS) {
  if (!crateDirs.some(crate => baseName(crate) === kit)) {
    failures.push('FAIL STALE RUST_ONLY_KITS names ' + kit + ', which is no crate directory; remove the entry');
  }
}

if (failures.length) {
  console.error(failures.join('\n'));
  console.error('cargo-workspace-merge-rule: ' + failures.length + ' failure(s) over ' + members.length +
    ' cargo members, ' + packageDirs.length + ' package kits, ' + kitDirectories('spec').length +
    ' contract kits');
  process.exitCode = 1;
} else {
  const paired = [...twinPackages.values()].filter(twins => twins.length).length;
  console.log('cargo-workspace-merge-rule: ' + members.length + ' cargo members, ' + crateDirs.length +
    ' crate directories, ' + packageDirs.length + ' package kits (' + paired + ' paired with a crate, ' +
    (packageDirs.length - [...twinPackages.values()].flat().length) + ' declared TypeScript-only), ' +
    kitDirectories('spec').length + ' contract kits, 0 failures');
}
