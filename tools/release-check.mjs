// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
// Release check: what a release would ship and what it would still need. Publishes nothing.
//
// Publishing stays a maintainer action (CONTRIBUTING.md:11 runs `pnpm release:private`) and the private
// registry is running infrastructure, so no job of this repository uploads. Two answers are printed
// before that action is ever taken:
//   pack    the archive each unit would ship, with its file list and version
//           (`npm pack --dry-run`, `cargo package --no-verify --allow-dirty --list`);
//   plan    the tag and the publication each release would still need.
// In a separate mode, compare supplied pnpm archives to the recorded digests without running a packer.
// No archive is written, nothing is uploaded, and no credential is read.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { chdir } from 'node:process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseCargo, parseSnapshot, releaseTags, twinOf } from './release-gate.mjs';
import { packages } from './workspace.mjs';

const defaultPublished = () => join(dirname(fileURLToPath(import.meta.url)), 'release-registry.json');

const compare = (a, b) => {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (const [index, part] of left.entries()) if (part !== right[index]) return part - right[index];
  return 0;
};

// Every packable unit of the working tree: a package under packages/ or adapters/, a crate under crates/.
export function units() {
  const crates = [];
  if (existsSync('crates')) {
    for (const entry of readdirSync('crates', { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = 'crates/' + entry.name + '/Cargo.toml';
      if (!existsSync(file)) continue;
      const parsed = parseCargo(file, readFileSync(file, 'utf8'));
      if (parsed) crates.push({ kind: 'crate', name: parsed.name, version: parsed.version, dir: 'crates/' + entry.name });
    }
  }
  const npmUnits = packages().map(entry => ({ kind: 'npm', name: entry.name, version: entry.version, dir: entry.dir }));
  return [...npmUnits, ...crates.sort((a, b) => a.name.localeCompare(b.name, 'en'))];
}

/**
 * What releasing each unit would still need, in the order a release takes it: the tag first, then the
 * publication. A unit the tag and the release record already carry needs nothing. A crate is never
 * published: nothing goes to crates.io before the public launch (00-roadmap.md:483).
 */
export function releasePlan({ units, tags, published, excluded = [] }) {
  const crates = units.filter(unit => unit.kind === 'crate');
  const kitOf = unit => unit.kind === 'crate' ? unit.name : twinOf(unit.name, crates)?.name ?? null;
  const superseded = new Set(excluded.map(entry => entry.name + '@' + entry.version));
  // An exclusion survives removal from the registry snapshot. Never propose recreating its tag.
  for (const entry of excluded) {
    // The shared snapshot can also contain a different workspace's package with the same slug.
    if (!units.some(unit => unit.kind === 'npm' && unit.name === entry.name)) continue;
    const twin = twinOf(entry.name, crates);
    if (twin) superseded.add(twin.name + '@' + entry.version);
  }
  const publishedOf = name => published
    .filter(record => record.name === name && !superseded.has(name + '@' + record.version))
    .map(record => record.version);
  const lines = [];
  for (const unit of units) {
    if (superseded.has(unit.name + '@' + unit.version)) {
      lines.push('HELD ' + unit.name + ' ' + unit.version + ': superseded publication, choose a new version');
      continue;
    }
    const kit = kitOf(unit);
    const tagged = kit ? tags.filter(tag => tag.kit === kit).map(tag => tag.version) : [];
    const releases = publishedOf(unit.name);
    const needsTag = Boolean(kit) && !tagged.includes(unit.version);
    const needsPublish = unit.kind === 'npm' && !releases.includes(unit.version);
    const tag = kit ? kit + '-v' + unit.version : 'no tag of its own';
    if (!needsTag && !needsPublish) {
      lines.push('NOTHING ' + unit.name + ' ' + unit.version + ': ' + (unit.kind === 'npm'
        ? (kit ? 'tag ' + tag + ' and the release record already carry it'
            : 'the release record already carries it; it publishes from a reviewed merge commit, no tag of its own')
        : 'tag ' + tag + ' carries it; crates.io publish is held until the public launch'));
      continue;
    }
    if (needsTag) lines.push('WOULD TAG ' + tag + ' on the commit that carries ' + unit.name + ' ' + unit.version);
    if (needsPublish) {
      lines.push('WOULD PUBLISH ' + unit.name + ' ' + unit.version + ' with pnpm release:private' +
        (kit ? ', after ' + tag + ' exists' : '') + ' (published: ' + (releases.sort(compare).join(', ') || 'none') +
        '; tags: ' + (tagged.sort(compare).join(', ') || 'none') + ')');
    }
    if (unit.kind === 'crate' && !releases.length) {
      lines.push('HELD ' + unit.name + ' ' + unit.version + ': nothing is published to crates.io before the public ' +
        'launch; users depend on the crate by git tag');
    }
  }
  return lines;
}

// The archive each unit would ship, written nowhere. npm answers with JSON, cargo with the file list.
export function pack(unit) {
  const command = unit.kind === 'npm'
    ? { bin: 'npm', args: ['pack', '--dry-run', '--json'], cwd: unit.dir }
    : { bin: 'cargo', args: ['package', '--no-verify', '--allow-dirty', '--list'], cwd: unit.dir };
  const run = spawnSync(command.bin, command.args, { cwd: command.cwd, encoding: 'utf8' });
  if (run.error || run.status !== 0) {
    return { unit, error: ((run.error?.message ?? run.stderr) || '').trim().split('\n')[0] || 'exit ' + run.status };
  }
  if (unit.kind === 'npm') {
    const packed = JSON.parse(run.stdout)[0];
    return { unit, file: packed.filename, files: packed.files.map(entry => entry.path) };
  }
  const files = run.stdout.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('warning'));
  return { unit, file: unit.name + '-' + unit.version + '.crate', files };
}

// npm's dry run can leave workspace ranges unresolved. Compare the actual pnpm output byte for byte.
function verifyArchives(directory, entries, snapshot) {
  if (!statSync(directory).isDirectory()) throw new Error('Expected an archive directory');
  let matched = 0;
  let skipped = 0;
  let failed = 0;
  for (const { name, version } of entries) {
    if (typeof name !== 'string' || typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
      throw new Error('Invalid archive identity for ' + name);
    }
    const id = name + '@' + version;
    const sameVersion = entry => entry.name === name && entry.version === version;
    const records = snapshot.publications.filter(sameVersion);
    const excluded = snapshot.excluded.some(sameVersion);
    if (excluded || !records.length) {
      skipped += 1;
      console.log('ARCHIVE SKIP ' + id + (excluded ? ' (superseded)' : ' (unrecorded)'));
      continue;
    }
    const file = name.slice(1).replace('/', '-') + '-' + version + '.tgz';
    const path = join(directory, file);
    try {
      if (records.length !== 1) throw new Error('duplicate publication records');
      if (!lstatSync(path).isFile()) throw new Error('expected a regular file');
      const { integrity } = records[0];
      const algorithm = integrity.split('-')[0];
      const digest = createHash(algorithm).update(readFileSync(path)).digest('base64');
      if (algorithm + '-' + digest !== integrity) throw new Error('integrity mismatch');
      matched += 1;
      console.log('ARCHIVE MATCH ' + id);
    } catch (error) {
      failed += 1;
      console.error('ARCHIVE FAIL ' + id + ' (' + file + '): ' + (error.code ?? error.message));
    }
  }
  console.log('archive check: ' + matched + ' matched, ' + failed + ' failed, ' + skipped + ' skipped.');
  if (!matched && !failed) console.error('No eligible recorded versions to verify.');
  return failed || !matched ? 1 : 0;
}

export function main(argv) {
  let skipPack;
  let snapshot;
  let tags;
  let all;
  try {
    const { values, tokens } = parseArgs({ args: argv, tokens: true, options: {
      repo: { type: 'string' }, published: { type: 'string' },
      'skip-pack': { type: 'boolean' }, 'verify-archives': { type: 'string' },
    } });
    const flags = tokens.filter(token => token.kind === 'option');
    if (flags.length !== Object.keys(values).length) throw new Error('Duplicate release check option');
    if (Object.values(values).includes('')) throw new Error('Expected a non-empty path');
    skipPack = values['skip-pack'];
    const published = values.published ?? defaultPublished();
    chdir(values.repo ?? '.');
    snapshot = parseSnapshot(readFileSync(published, 'utf8'), published);
    if (values['verify-archives']) return verifyArchives(values['verify-archives'], packages(), snapshot);
    tags = releaseTags('.');
    all = units();
  } catch (error) {
    console.error('release check: ' + error.message);
    return 2;
  }

  let failed = 0;
  if (!skipPack) {
    for (const unit of all) {
      const packed = pack(unit);
      if (packed.error) {
        failed += 1;
        console.error('PACK-FAIL ' + unit.name + ' ' + unit.version + ': ' + packed.error);
        continue;
      }
      console.log('PACK ' + packed.unit.name + ' ' + packed.unit.version + ' -> ' + packed.file + ' (' +
        packed.files.length + ' files: ' + packed.files.join(', ') + ')');
    }
  }
  console.log('Version plan only. Use --verify-archives <directory> to compare pnpm archives with recorded digests.');
  for (const line of releasePlan({ units: all, tags, published: snapshot.publications, excluded: snapshot.excluded })) {
    console.log(line);
  }
  console.log('release check: ' + all.length + ' units, ' + snapshot.publications.length + ' published versions, ' +
    tags.length + ' release tags' + (failed ? ', ' + failed + ' pack failure(s)' : '') +
    '. Nothing was published and no archive was written.');
  return failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
