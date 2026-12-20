// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const releases = Object.freeze([
  {
    "name": "@ever-co/errors",
    "version": "0.1.0",
    "integrity": "sha512-XPWM+QCS+dYpvhdfFuzoLaXTq6B0rTcNoUocJ7Hn0XlUFe9VpsQ2TN/7t0RhHcv2NRI9XL7mWCEzTiXibJ49Jg==",
    "file": "errors-0.1.0.tgz"
  },
  {
    "name": "@ever-co/money",
    "version": "0.1.1",
    "integrity": "sha512-ds8jSwpfinu1idWXU3z7/zhy+R3/ottTa6VgxSx66UNeiLqCjWv6zaewcUlAz9tzBv5LqBSfTfFbjyBj/UkdRQ==",
    "file": "money-0.1.1.tgz"
  },
  {
    "name": "@ever-co/pagination",
    "version": "0.1.0",
    "integrity": "sha512-G3VZ9SluuFAJAuLE2G7H2B6XzUvxzHYxymyATAyNim4v7swZ52s98NpDNRXcxIF3O466ry13rUSJMn8Vn3W51Q==",
    "file": "pagination-0.1.0.tgz"
  },
  {
    "name": "@ever-co/query",
    "version": "0.1.0",
    "integrity": "sha512-8Nc/GIvfu82OxTIOaY52QlHYsOIFQH7AsZS0bH6PxNqgP+zmX/kFy25ujkSgEJOGG9QMX93SQ6YIIHXFwn4CjQ==",
    "file": "query-0.1.0.tgz"
  }
].map(Object.freeze));

const maxBytes = 4 * 1024 * 1024;
const tokenVariable = 'EVER_NPM_TOKEN';

/** Every archive name must follow from its package name and exact version; nothing else may reach the disk. */
function manifestEntries(approved) {
  const seen = new Set();
  return approved.map(entry => {
    const { name, version, file } = entry;
    if (!/^@ever-co\/[a-z][a-z0-9-]*$/.test(name) || !/^\d+\.\d+\.\d+$/.test(version) ||
        file !== name.slice('@ever-co/'.length) + '-' + version + '.tgz' || seen.has(name)) {
      throw new Error('Invalid release manifest');
    }
    seen.add(name);
    return entry;
  });
}

/**
 * Download each approved archive straight from a private registry. Request paths come only from the
 * manifest, every response digest is checked before anything is returned, and nothing is written here.
 */
export async function fetchReleases(registry, token, approved = releases, fetchImpl = fetch) {
  const entries = manifestEntries(approved);
  if (!entries.length) throw new Error('Empty release manifest');
  if (!token) throw new Error('Registry mode needs ' + tokenVariable);
  const base = String(registry).replace(/\/+$/, '');
  if (!/^https?:\/\/[^/]+$/.test(base)) throw new Error('Registry URL must be an http(s) origin');
  const archives = new Map();
  for (const { name, version, file, integrity } of entries) {
    const url = base + '/' + name.replace('/', '%2f') + '/-/' + file;
    const response = await fetchImpl(url, {
      redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { authorization: 'Bearer ' + token, accept: 'application/octet-stream' },
    });
    if (!response.ok) throw new Error('Registry answered ' + response.status + ' for ' + name + '@' + version);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > maxBytes) {
      throw new Error('Unexpected registry response size for ' + name);
    }
    const digest = 'sha512-' + createHash('sha512').update(bytes).digest('base64');
    if (digest !== integrity) throw new Error('Unexpected registry integrity for ' + name + '@' + version);
    archives.set(file, bytes);
  }
  return archives;
}

function isDirectory(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw new Error('Expected an ordinary directory');
  return Boolean(stat);
}

function verifiedBytes(path, entry) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size === 0 || stat.size > maxBytes) {
    throw new Error('Expected a regular release file for ' + entry.name);
  }
  const bytes = readFileSync(path);
  const digest = 'sha512-' + createHash('sha512').update(bytes).digest('base64');
  if (digest !== entry.integrity) throw new Error('Unexpected release integrity for ' + entry.name);
  return bytes;
}

/** Stage verified inputs outside the package directories. Never overwrite an existing archive. */
export function stageArtifacts(source, target, approved = releases) {
  if (!isDirectory(source)) throw new Error('Release input directory not found');
  const inputs = manifestEntries(approved).map(entry => verifiedBytes(join(source, entry.file), entry));
  if (!inputs.length) throw new Error('Empty release manifest');
  if (!isDirectory(target)) mkdirSync(target);
  const missing = approved.map(entry => {
    const path = join(target, entry.file);
    if (!lstatSync(path, { throwIfNoEntry: false })) return path;
    verifiedBytes(path, entry);
    return null;
  });
  for (const [index, path] of missing.entries()) {
    if (path) writeFileSync(path, inputs[index], { flag: 'wx', mode: 0o600 });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = fileURLToPath(new URL('../.artifacts/', import.meta.url));
  const flag = process.argv.indexOf('--registry');
  if (flag !== -1) {
    const registry = process.argv[flag + 1];
    if (!registry || registry.startsWith('--')) {
      console.error('release inputs: --registry needs <url> and ' + tokenVariable + '; a reader credential only');
      process.exit(2);
    }
    try {
      const staging = mkdtempSync(join(tmpdir(), 'release-inputs-'));
      try {
        for (const [file, bytes] of await fetchReleases(registry, process.env[tokenVariable])) {
          writeFileSync(join(staging, file), bytes);
        }
        stageArtifacts(resolve(staging), resolve(target));
      } finally {
        rmSync(staging, { recursive: true, force: true });
      }
    } catch (error) {
      console.error('release inputs: ' + (error.cause ? error.message + ': ' + error.cause.message : error.message));
      process.exit(1);
    }
  } else {
    stageArtifacts(resolve(process.argv[2] ?? process.env.RELEASE_INPUTS ?? '/opt/release-inputs'), resolve(target));
  }
  console.log('Verified release inputs', releases.map(entry => entry.name + '@' + entry.version).join(', '));
}
