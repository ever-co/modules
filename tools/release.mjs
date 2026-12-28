// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
import { spawnSync } from 'node:child_process';
import { strict as assert } from 'node:assert';
import { parseSnapshot } from './release-gate.mjs';
import { packages, read } from './workspace.mjs';

const registry = 'https://npm.pkg.github.com';
const [name, version, mode] = process.argv.slice(2);
const pkg = packages().find(p => p.name === name);
assert(pkg && pkg.version === version, 'Specify an exact workspace package and its current version');
assert.match(version, /^0\.\d+\.\d+$/, 'Only private development versions can be released');
assert.equal(pkg.publishConfig?.registry, registry);
assert.equal(pkg.publishConfig?.access, 'restricted');
assert(!pkg.private && !pkg.scripts?.prepublishOnly && !pkg.scripts?.prepack);
assert(!mode || mode === '--publish', 'Omit the flag for a dry run, or explicitly pass --publish');

// The snapshot can rule out a version. Only a fresh registry check can confirm availability.
if (mode === '--publish') {
  const file = new URL('./release-registry.json', import.meta.url);
  const snapshot = parseSnapshot(read(file), file.pathname);
  const matches = entry => entry.name === name && entry.version === version;
  assert(!snapshot.excluded.some(matches), name + '@' + version + ' was superseded');
  assert(!snapshot.publications.some(matches), name + '@' + version + ' was already published');
}

// Run through the package manager already selected for this checkout.
// No package lifecycle hook runs while the registry credential is available.
const manager = process.env.npm_execpath;
assert(manager, 'Use pnpm release:private');
const args = ['publish', '--ignore-scripts', '--access', 'restricted', '--registry', registry];
if (!mode) args.push('--dry-run');
const isJS = /\.[cm]?js$/i.test(manager);
const child = spawnSync(isJS ? process.execPath : manager, isJS ? [manager, ...args] : args,
  { cwd: pkg.dir, stdio: 'inherit', shell: false });
if (child.error) throw child.error;
process.exitCode = child.status ?? 1;
