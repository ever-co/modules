// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
// Release gate: a version is released only when its tag matches the published package.
//
// For every package and crate in a workspace three sources are compared:
//   manifest   the version in package.json or Cargo.toml at the gated revision;
//   tag        the release tag <kit>-v<version> and the version the tagged source really carries;
//   published  what the registry reports as published. Offline that is the checked-in snapshot
//              (--published) or --expect inputs; --registry --live asks the registry itself and
//              needs a credential, so it never runs on a push.
//   held       the reviewed decision that one named version is deliberately not released yet, listed in
//              tools/release-registry.json next to excluded. It speaks for exactly one name and version,
//              and only for the release record that version is missing.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const semver = /^\d+\.\d+\.\d+$/;
const tagPattern = /^(.+)-v(\d+\.\d+\.\d+)$/;
// A hold names a unit of these workspaces: an @ever-co package or an ever-/ever-module- crate.
const unitName = /^(@ever-co\/|ever-)[a-z0-9][a-z0-9-]*$/;
const tokenVariable = 'EVER_NPM_TOKEN';

const compare = (a, b) => {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (const [index, part] of left.entries()) if (part !== right[index]) return part - right[index];
  return 0;
};

function git(repo, args) {
  const child = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (child.error) throw child.error;
  return child;
}

export function parseCargo(path, text) {
  const fields = {};
  let inPackage = false;
  for (const line of text.replaceAll('\r\n', '\n').split('\n')) {
    const section = line.match(/^\s*\[([^\]]+)\]/);
    if (section) {
      inPackage = section[1].trim() === 'package';
      continue;
    }
    if (!inPackage) continue;
    const field = line.match(/^\s*(name|version)\s*=\s*"([^"]*)"/);
    if (field) fields[field[1]] = field[2];
  }
  if (!fields.name || !semver.test(fields.version ?? '')) throw new Error('Missing [package] name or version in ' + path);
  return { ...fields, kind: 'crate', path };
}

export function parsePackage(path, text) {
  const { name, version } = JSON.parse(text);
  if (!name || !semver.test(version ?? '')) throw new Error('Missing name or version in ' + path);
  return { name, version, kind: 'npm', path };
}

/** Manifest paths of packages, adapters and crates at a revision. */
export function manifestPaths(repo, rev) {
  const listed = git(repo, ['ls-tree', '-r', '--name-only', rev, '--', 'packages', 'adapters', 'crates']);
  if (listed.status !== 0) throw new Error('Cannot list the workspace at ' + rev + ': ' + listed.stderr.trim());
  return listed.stdout.split('\n')
    .filter(path => /\/(package\.json|Cargo\.toml)$/.test(path))
    .sort();
}

/** One manifest by path at a revision, or null when the path is not in that revision. */
export function readManifest(repo, rev, path) {
  const shown = git(repo, ['show', `${rev}:${path}`]);
  if (shown.status !== 0) return null;
  try {
    return path.endsWith('.toml') ? parseCargo(path, shown.stdout) : parsePackage(path, shown.stdout);
  } catch (error) {
    throw new Error('Cannot read ' + path + ' at ' + rev + ': ' + error.message);
  }
}

export function releaseTags(repo) {
  const listed = git(repo, ['for-each-ref',
    '--format=%(refname:lstrip=2)\t%(objecttype)\t%(objectname)\t%(*objectname)', 'refs/tags']);
  if (listed.status !== 0) throw new Error('Cannot list release tags: ' + listed.stderr.trim());
  const tags = [];
  for (const line of listed.stdout.split('\n')) {
    if (!line) continue;
    const [name, type, tagged, peeled] = line.split('\t');
    const matched = tagPattern.exec(name);
    if (!matched) continue;
    const commit = type === 'tag' ? peeled : tagged;
    if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('Tag ' + name + ' does not resolve to a commit');
    tags.push({ name, kit: matched[1], version: matched[2], commit });
  }
  return tags.sort((a, b) => a.kit.localeCompare(b.kit, 'en') || compare(a.version, b.version));
}

/**
 * The crate whose release tag also publishes an npm package: `ever-<slug>` or `ever-module-<slug>`,
 * where the slug is the scoped name without its `nestjs` affixes. A package with no such crate
 * publishes from a reviewed merge commit and carries no tag of its own.
 */
export function twinOf(name, crates) {
  const slug = name.replace(/^@[^/]+\//, '').replace(/-nestjs$/, '').replace(/^nestjs-/, '');
  return crates.find(crate => crate.name === 'ever-' + slug || crate.name === 'ever-module-' + slug) ?? null;
}

/**
 * The gate itself: pure, so every rule is testable without a checkout or a registry.
 * `read(unit, revision)` answers with that package or crate's manifest version, or null.
 * A version that was published and then superseded is listed in `excluded` (the same list the release
 * receipts carry): it stays visible as a warning, because it can never be republished or re-tagged.
 * A version that is deliberately not released yet is listed in `held`, with the reason a reviewer can
 * audit. It downgrades one thing — the missing release record of that exact name and version — from
 * FAIL UNRELEASED to WARN HELD, and it counts as a warning, never as a failure. Everything the tags and
 * the registry do say about that version keeps failing: a published version with no tag is still
 * FAIL UNTAGGED, a bad anchor is still FAIL ANCHOR, a version a tag contradicts is still FAIL
 * TAG-VERSION, a twin that drifted is still FAIL TWIN and a pin is still FAIL PIN. The moment the held
 * version is published (or tagged, for a crate) the hold has nothing left to silence: it becomes a
 * WARN HELD-SPENT telling the operator to delete it, so a hold cannot outlive its decision.
 */
export function compareReleases({ rev, units, tags, published, excluded = [], held = [], read, origin }) {
  const failures = [];
  const warnings = [];
  const notes = [];
  const crates = units.filter(unit => unit.kind === 'crate');
  const kitOf = new Map(units.map(unit => [unit.name,
    unit.kind === 'crate' ? unit.name : twinOf(unit.name, crates)?.name ?? null]));
  const key = (name, version) => name + '@' + version;
  const holdOf = new Map();
  const heldMatched = new Set();
  for (const entry of held) holdOf.set(key(entry.name, entry.version), entry);
  const superseded = new Map();
  for (const entry of excluded) superseded.set(key(entry.name, entry.version), { name: entry.name, version: entry.version });
  for (const record of published) if (superseded.has(key(record.name, record.version))) superseded.set(key(record.name, record.version), { name: record.name, version: record.version });
  const publishedOf = name => published.filter(record => record.name === name && !superseded.has(key(name, record.version)))
    .sort((a, b) => compare(a.version, b.version));
  const supersededOf = name => [...superseded.values()].filter(entry => entry.name === name).sort((a, b) => compare(a.version, b.version));
  const tagsOf = kit => tags.filter(tag => tag.kit === kit);
  const versions = list => [...new Set(list.map(entry => entry.version))].sort(compare).join(', ') || 'none';

  for (const unit of units) {
    const records = publishedOf(unit.name);
    const kit = kitOf.get(unit.name);
    const tagged = kit ? tagsOf(kit) : [];
    const twin = kit && unit.kind === 'npm' ? crates.find(crate => crate.name === kit) : null;
    const superseded = supersededOf(unit.name);
    const hold = holdOf.get(key(unit.name, unit.version)) ?? null;
    if (hold) heldMatched.add(key(unit.name, unit.version));
    if (twin) {
      const twinVersion = read(twin, rev);
      if (twinVersion && twinVersion !== unit.version) {
        failures.push('FAIL TWIN ' + unit.name + ' ' + unit.version + ' and crate ' + twin.name + ' ' +
          twinVersion + ' must carry one version');
      }
    }
    for (const entry of superseded) {
      warnings.push('WARN EXCLUDED ' + unit.name + ' ' + entry.version + ' is published outside the approved ' +
        'release set; a version is never republished or retagged' +
        (kit && !tagged.some(tag => tag.version === entry.version) ? ' and has no tag ' + kit + '-v' + entry.version : ''));
    }
    // Nothing published and no tag naming the manifest version is not a benign state. A crate in these
    // repositories is private by construction: the workspace [workspace.package] sets `publish = false`,
    // every crates/*/Cargo.toml inherits it with `publish.workspace = true`, and tools/catalog.mjs asserts
    // "Crates must remain private" — so the crate's git tag *is* its release record, and for a package the
    // published version is. A manifest version with neither is an unreleased version sitting in develop, so
    // it falls through to FAIL UNRELEASED below; the note is kept because "nothing has ever been published
    // for this unit" is what the operator has to act on, and only --verbose prints it.
    if (!records.length && !tagged.length && !superseded.length) {
      notes.push('unreleased ' + unit.name + ' ' + unit.version + ': no publication and no tag names it');
    }

    // A crate is released by its tag; nothing is published to crates.io before the public launch.
    const npmTwin = unit.kind === 'crate'
      ? units.find(other => other.kind === 'npm' && kitOf.get(other.name) === unit.name) : null;
    const known = [...records, ...(npmTwin ? publishedOf(npmTwin.name) : []), ...superseded];
    const tagMissing = Boolean(kit) && !tagged.some(tag => tag.version === unit.version);
    const publishMissing = unit.kind === 'npm' && !records.some(record => record.version === unit.version);
    const unreleased = unit.kind === 'crate' ? tagMissing : publishMissing;
    const missing = (tagMissing ? ' no tag ' + kit + '-v' + unit.version : '') +
      (tagMissing && publishMissing ? ' and' : '') +
      (publishMissing ? ' no published version' : '');
    // A published version with no tag is named by UNTAGGED instead, so each defect is named once.
    if (unreleased && hold) {
      // The hold is a reviewed decision about this name and version, so it answers the one question the
      // failure asks — why nothing releases this manifest version — and repeats the evidence verbatim.
      warnings.push('WARN HELD ' + hold.name + ' ' + hold.version + ' is the manifest at ' + rev +
        ' and is held back from release: ' + hold.reason + ' (still' + missing + '; published: ' +
        versions(known) + '; tags: ' + versions(tagged) + ')');
    } else if (unreleased) {
      failures.push('FAIL UNRELEASED ' + unit.name + ' ' + unit.version + ' is the manifest at ' + rev +
        ' but has' + missing + ' (published: ' + versions(known) + '; tags: ' + versions(tagged) + ')');
    } else if (hold) {
      warnings.push('WARN HELD-SPENT ' + hold.name + ' ' + hold.version + ' is ' +
        (unit.kind === 'crate' ? 'tagged ' + kit + '-v' + hold.version : 'published') +
        ', so the hold written for it silences nothing any more: delete it from the held list');
    }

    for (const record of records) {
      if (kit && !tagged.some(tag => tag.version === record.version)) {
        failures.push('FAIL UNTAGGED ' + record.name + ' ' + record.version + ' is published' +
          (record.source ? ' from ' + record.source.repo + ' ' + record.source.commit.slice(0, 8) : '') +
          ' while the newest tag for ' + kit + ' is ' + (tagged.at(-1)?.name ?? 'none') +
          ' and the published versions are ' + versions(records) + ': expected tag ' + kit + '-v' + record.version);
      }
      // A package with no crate twin publishes from a reviewed merge commit and carries no tag of its
      // own, but its publication still has to name the commit that really carries that version.
      if (!record.source) continue;
      const carried = read(unit, record.source.commit);
      if (carried === null) {
        failures.push('FAIL ANCHOR ' + record.name + ' ' + record.version + ': ' + record.source.repo + ' ' +
          record.source.commit + ' does not contain that package');
      } else if (carried !== record.version) {
        failures.push('FAIL ANCHOR ' + record.name + ': published ' + record.version + ' but ' +
          record.source.repo + ' ' + record.source.commit.slice(0, 8) + ' carries ' + carried);
      }
    }

    for (const tag of tagged) {
      if (records.length && !records.some(record => record.version === tag.version)) {
        failures.push('FAIL UNPUBLISHED ' + tag.name + ': tagged in ' + origin + ' but the published set for ' +
          unit.name + ' is ' + versions(records));
      }
      const carried = read(unit, tag.commit);
      if (carried === null) {
        failures.push('FAIL TAG-ABSENT ' + tag.name + ': ' + unit.name + ' is not in the tagged source');
      } else if (carried !== tag.version) {
        failures.push('FAIL TAG-VERSION ' + tag.name + ': the tag names ' + tag.version + ' but the tagged ' +
          unit.name + ' says ' + carried);
      }
    }
  }

  const claimed = new Set([...kitOf.values()].filter(Boolean));
  for (const tag of tags) {
    if (!claimed.has(tag.kit)) notes.push('unclaimed ' + tag.name + ': no package or crate releases through ' + tag.kit);
  }
  // A hold is read only against the units of the repository being gated, so one that matches nothing here
  // says nothing: it names a unit of a sibling repository, or the manifest moved on and the entry was
  // left behind. Worth seeing, not a defect in a release, so it stays a note.
  for (const entry of held) {
    if (heldMatched.has(key(entry.name, entry.version))) continue;
    const named = units.find(other => other.name === entry.name);
    notes.push('inert hold ' + entry.name + ' ' + entry.version + ': ' +
      (named ? 'the manifest of ' + named.name + ' here carries ' + named.version + ' instead'
        : 'no unit of ' + origin + ' is named ' + entry.name));
  }
  return { failures, warnings, notes };
}

/**
 * The release manifest the publish job consumes: every pinned primitive version must be a version
 * the published set carries, with the digest the publish job is about to feed the build.
 */
export function checkPins(pinned, published) {
  const failures = [];
  for (const entry of pinned) {
    const record = published.find(item => item.name === entry.name && item.version === entry.version);
    if (!record) {
      failures.push('FAIL PIN ' + entry.name + '@' + entry.version +
        ' is a release input of this workspace but no published version matches it');
    } else if (record.integrity && record.integrity !== entry.integrity) {
      failures.push('FAIL PIN ' + entry.name + '@' + entry.version + ': the release input says ' +
        entry.integrity.slice(0, 20) + '… and the published package says ' + record.integrity.slice(0, 20) + '…');
    }
  }
  return failures;
}

/**
 * What the build installs has to be what the release manifest stages: every pinned release input must
 * appear in the lockfile as that `.artifacts/` tarball, with the digest the manifest declares. Two
 * files that disagree describe two different archives, and only the install would notice.
 */
export function checkLockfile(pinned, lockText, file) {
  const digests = new Map();
  let pending = null;
  for (const line of lockText.replaceAll('\r\n', '\n').split('\n')) {
    const entry = /^ {2}'(@ever-co\/[^'@]+)@file:([^']+)':/.exec(line);
    if (entry) {
      pending = { name: entry[1], file: entry[2].split('/').pop() };
      continue;
    }
    if (!pending) continue;
    const resolution = /^ {4}resolution: \{integrity: ([A-Za-z0-9+/=-]+)[,}]/.exec(line);
    if (resolution) digests.set(pending.name + '@' + pending.file, resolution[1]);
    pending = null;
  }
  const failures = [];
  for (const entry of pinned) {
    const locked = digests.get(entry.name + '@' + entry.file);
    if (locked === undefined) {
      failures.push('FAIL PIN ' + entry.name + '@' + entry.version + ': ' + file + ' installs no ' +
        entry.file + ', so it does not install the archive this workspace pins');
      continue;
    }
    if (locked !== entry.integrity) {
      failures.push('FAIL PIN ' + entry.name + '@' + entry.version + ': the release input says ' +
        entry.integrity.slice(0, 20) + '… and ' + file + ' says ' + locked.slice(0, 20) + '…');
    }
  }
  return failures;
}

/** Published versions and digests read from a registry packument. */
export function fromPackument(name, body) {
  const entries = Object.entries(body?.versions ?? {});
  if (!entries.length) throw new Error(name + ' reports no published version');
  return entries
    .map(([version, entry]) => ({ name, version, integrity: entry?.dist?.integrity ?? null, source: null }))
    .sort((a, b) => compare(a.version, b.version));
}

export function parseExpect(entry) {
  if (!entry?.startsWith('@')) throw new Error('--expect wants @scope/name@version, got ' + entry);
  const at = entry.indexOf('@', 1);
  const name = entry.slice(0, at);
  const version = entry.slice(at + 1);
  if (!semver.test(version)) throw new Error('--expect wants @scope/name@version, got ' + entry);
  return { name, version, integrity: null, source: null };
}

export function parseSnapshot(text, file) {
  let snapshot;
  try {
    snapshot = JSON.parse(text);
  } catch (error) {
    throw new Error(file + ' is not readable JSON: ' + error.message);
  }
  if (!Array.isArray(snapshot.publications)) throw new Error(file + ' needs a publications array');
  for (const record of snapshot.publications) {
    if (typeof record.name !== 'string' || !record.name.startsWith('@ever-co/') ||
        !semver.test(record.version ?? '') || !/^(sha512-|sha256-)[A-Za-z0-9+/=]+$/.test(record.integrity ?? '') ||
        (record.source && (typeof record.source.repo !== 'string' || !/^[0-9a-f]{40}$/.test(record.source.commit ?? '')))) {
      throw new Error(file + ' has a malformed publication: ' + JSON.stringify(record));
    }
  }
  if (!Array.isArray(snapshot.excluded ?? [])) throw new Error(file + ' needs excluded to be an array');
  if (!Array.isArray(snapshot.held ?? [])) throw new Error(file + ' needs held to be an array');
  const held = (snapshot.held ?? []).map(entry => {
    // A hold names one version and says why, or it is not a hold: no range, no name-only entry, no
    // reason-free placeholder a later reader cannot audit.
    if (typeof entry?.name !== 'string' || !unitName.test(entry.name) ||
        !semver.test(entry.version ?? '') || typeof entry.reason !== 'string' || !entry.reason.trim()) {
      throw new Error(file + ' has a malformed held version: ' + JSON.stringify(entry));
    }
    return { name: entry.name, version: entry.version, reason: entry.reason.trim() };
  });
  const excluded = (snapshot.excluded ?? []).map(entry => {
    let record = entry;
    try {
      if (typeof entry === 'string') record = parseExpect(entry);
    } catch {
      throw new Error(file + ' has a malformed excluded version: ' + JSON.stringify(entry));
    }
    if (typeof record?.name !== 'string' || !record.name.startsWith('@ever-co/') || !semver.test(record.version ?? '')) {
      throw new Error(file + ' has a malformed excluded version: ' + JSON.stringify(entry));
    }
    return { name: record.name, version: record.version };
  });
  return { publications: snapshot.publications, excluded, held };
}

const usage = `usage: node tools/release-gate.mjs [options]
  --repo <path>            checkout to gate (default: this repository)
  --rev <rev>              revision whose manifests are read (default: HEAD)
  --published <file>       checked-in snapshot of the published versions, no credential needed
  --expect <name>@<ver>    add one published version by hand (repeatable)
  --source <name>=<path>   checkout of another repository named by a snapshot publication
  --registry <url> --live  ask the registry instead of the snapshot; needs ${tokenVariable}
  --write <file>           rewrite the snapshot from a live run
  --verbose                also print units nothing was said about
  -h, --help               this text`;

function parseArgs(argv) {
  const options = {
    repo: resolve(dirname(fileURLToPath(import.meta.url)), '..'),
    rev: 'HEAD', published: null, expect: [], sources: new Map(), live: false, registry: null, write: null,
  };
  for (const [index, argument] of argv.entries()) {
    const next = argv[index + 1];
    if (argument === '--repo') options.repo = resolve(next ?? '');
    else if (argument === '--rev') options.rev = next;
    else if (argument === '--published') options.published = resolve(next ?? '');
    else if (argument === '--expect') options.expect.push(next);
    else if (argument === '--source') {
      const separator = (next ?? '').indexOf('=');
      if (separator < 1) throw new Error('--source wants name=path, got ' + next);
      options.sources.set(next.slice(0, separator), resolve(next.slice(separator + 1)));
    } else if (argument === '--registry') { options.registry = next; options.live = true; }
    else if (argument === '--live') options.live = true;
    else if (argument === '--write') options.write = resolve(next ?? '');
    else if (argument === '--verbose') options.verbose = true;
    else if (argument === '-h' || argument === '--help') options.help = true;
  }
  return options;
}

async function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error('release gate: ' + error.message);
    return 2;
  }
  if (options.help) {
    console.log(usage);
    return 0;
  }
  const root = git(options.repo, ['rev-parse', '--show-toplevel']);
  if (root.status !== 0) {
    console.error('release gate: ' + (root.stderr.trim() || 'not a git checkout: ' + options.repo));
    return 2;
  }
  const repo = resolve(root.stdout.trim());
  // Publications name the repository, not the folder it was cloned into, so a worktree or a
  // differently named checkout still resolves its own records.
  const remote = git(repo, ['config', '--get', 'remote.origin.url']);
  const origin = (remote.status === 0 ? remote.stdout.trim().replaceAll('\\', '/').split('/').pop() : '')
    .replace(/\.git$/, '') || root.stdout.trim().replaceAll('\\', '/').split('/').pop();

  let paths;
  let units;
  try {
    paths = manifestPaths(repo, options.rev);
    units = paths.map(path => readManifest(repo, options.rev, path)).filter(Boolean);
  } catch (error) {
    console.error('release gate: ' + error.message);
    return 2;
  }
  if (!units.length) {
    console.error('release gate: no package or crate manifest at ' + options.rev);
    return 2;
  }

  let tags;
  try {
    tags = releaseTags(repo);
  } catch (error) {
    console.error('release gate: ' + error.message);
    return 2;
  }
  if (!tags.length) console.warn('WARN NO-TAGS ' + origin + ' has no release tag; a shallow checkout has none either');

  // The release manifest and the lockfile belong to the repository being gated and to the revision being
  // gated: like every manifest they are read out of the commit, so --rev moves them and a working-tree
  // edit counts only once it is committed.
  const pinnedFile = 'tools/release-inputs.mjs';
  const shown = git(repo, ['show', options.rev + ':' + pinnedFile]);
  let pinned = [];
  if (shown.status === 0) {
    // The revision's own manifest is executed, not the one sitting in the working tree. A scratch file
    // rather than a data: URL, because the module guards its command line with fileURLToPath.
    const scratch = mkdtempSync(join(tmpdir(), 'release-gate-'));
    try {
      const staged = join(scratch, 'release-inputs.mjs');
      writeFileSync(staged, shown.stdout);
      pinned = (await import(pathToFileURL(staged).href)).releases ?? [];
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }

  let snapshot;
  try {
    // Live checks still need the revision's source commits and exclusion decisions.
    const baseline = options.live && !options.published
      ? git(repo, ['show', options.rev + ':tools/release-registry.json']) : null;
    snapshot = options.published
      ? parseSnapshot(readFileSync(options.published, 'utf8'), options.published)
      : baseline?.status === 0 ? parseSnapshot(baseline.stdout, 'tools/release-registry.json')
      : { publications: [], excluded: [], held: [] };
    snapshot.publications = [...snapshot.publications, ...options.expect.map(parseExpect)];
  } catch (error) {
    console.error('release gate: ' + error.message);
    return 2;
  }
  let published = snapshot.publications;

  if (options.live) {
    const token = process.env[tokenVariable];
    if (!token || !options.registry) {
      console.error('release gate: live mode needs --registry <url> and ' + tokenVariable +
        '; a job that runs on every push stays offline');
      return 2;
    }
    const names = new Set([...published.map(record => record.name), ...pinned.map(pin => pin.name),
      ...units.filter(unit => unit.kind === 'npm').map(unit => unit.name)]);
    published = [];
    for (const name of [...names].sort()) {
      const url = options.registry.replace(/\/+$/, '') + '/' + name.replace('/', '%2f');
      const response = await fetch(url, {
        redirect: 'error', signal: AbortSignal.timeout(30000),
        headers: { authorization: 'Bearer ' + token, accept: 'application/json' },
      });
      if (!response.ok) {
        console.error('release gate: ' + name + ' answered ' + response.status + ' at ' + url);
        return 2;
      }
      try {
        for (const record of fromPackument(name, await response.json())) {
          if (!semver.test(record.version) || !/^(sha512-|sha256-)[A-Za-z0-9+/=]+$/.test(record.integrity ?? '')) {
            throw new Error(name + '@' + record.version + ' reports an invalid version or integrity');
          }
          const previous = snapshot.publications.find(item =>
            item.name === name && item.version === record.version);
          if (previous?.integrity && previous.integrity !== record.integrity) {
            throw new Error(name + '@' + record.version + ' changed integrity since the recorded publication');
          }
          if (previous?.source) record.source = previous.source;
          published.push(record);
        }
      } catch (error) {
        console.error('release gate: ' + error.message);
        return 2;
      }
    }
  }

  // A publication names the repository and commit it was packed from. That checkout is the primary
  // one unless the snapshot points at a sibling repository passed with --source.
  const checkouts = new Map([[origin, repo], ...options.sources]);
  const scanned = new Map();
  const pathOf = (checkout, unit) => {
    const known = paths.find(path => path === unit.path);
    if (known) return known;
    const key = checkout + '\n' + unit.name;
    if (!scanned.has(key)) {
      const found = manifestPaths(checkout, options.rev).find(path => {
        const manifest = readManifest(checkout, options.rev, path);
        return manifest?.name === unit.name;
      });
      scanned.set(key, found ?? null);
    }
    return scanned.get(key);
  };
  const read = (unit, revision) => {
    const record = published.find(entry => entry.name === unit.name && entry.source);
    const checkout = checkouts.get(record?.source?.repo ?? origin);
    if (!checkout) return null;
    const path = pathOf(checkout, unit);
    if (!path) return null;
    return readManifest(checkout, revision, path)?.version ?? null;
  };

  const result = compareReleases({
    rev: options.rev, units, tags, published, excluded: snapshot.excluded, held: snapshot.held, read, origin,
  });
  if (!pinned.length) result.notes.push('no release inputs in ' + origin + ': nothing here consumes a published primitive');
  const lockFile = 'pnpm-lock.yaml';
  const lock = git(repo, ['show', options.rev + ':' + lockFile]);
  if (pinned.length && lock.status !== 0) {
    result.notes.push('no ' + lockFile + ' at ' + options.rev + ': nothing here installs a pinned release input');
  }
  const failures = [...result.failures, ...checkPins(pinned, published),
    ...(pinned.length && lock.status === 0 ? checkLockfile(pinned, lock.stdout, lockFile) : [])];
  for (const line of failures) console.error(line);
  for (const line of result.warnings) console.warn(line);
  if (options.verbose) for (const line of result.notes) console.log(line);
  const gated = new Set();
  for (const unit of units) {
    if (published.some(record => record.name === unit.name)) gated.add(unit.name);
    const kit = unit.kind === 'crate' ? unit.name : twinOf(unit.name, units.filter(u => u.kind === 'crate'))?.name;
    if (kit && tags.some(tag => tag.kit === kit)) gated.add(unit.name);
  }
  console.log('release gate: ' + origin + '@' + options.rev.slice(0, 8) + ' checked ' + gated.size + '/' +
    units.length + ' units against ' + tags.length + ' tags and ' + published.length + ' published versions: ' +
    failures.length + ' failure(s), ' + result.warnings.length + ' warning(s)');
  if (options.live && options.write && !failures.length) {
    const excluded = snapshot.excluded.map(entry => entry.name + '@' + entry.version);
    // A refresh of the published set is not a decision about holds, so the reviewed ones travel to the
    // file the next run reads instead of disappearing with the registry answers.
    writeFileSync(options.write, JSON.stringify({ publications: published, excluded, held: snapshot.held }, undefined, 2) + '\n');
    console.log('wrote ' + published.length + ' published versions to ' + options.write);
  }
  return failures.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
