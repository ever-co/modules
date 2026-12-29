// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const releases = Object.freeze([
  {
    "name": "@ever-co/app-token",
    "version": "0.1.0",
    "integrity": "sha512-o82QCehRd+57AlKoxAcUS3pO7sRgxG/lcrBWSLYsKN3uC+kaRtfJ6tIoqoVzfB9/I/SfTa9LFmDAvokp4kWaFQ==",
    "file": "app-token-0.1.0.tgz"
  },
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
  const seen = new Set();
  const inputs = approved.map(entry => {
    const { name, version, file } = entry;
    if (!/^@ever-co\/[a-z][a-z0-9-]*$/.test(name) || !/^\d+\.\d+\.\d+$/.test(version) ||
        file !== name.slice('@ever-co/'.length) + '-' + version + '.tgz' || seen.has(name)) {
      throw new Error('Invalid release manifest');
    }
    seen.add(name);
    return verifiedBytes(join(source, file), entry);
  });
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
  const source = process.argv[2] ?? process.env.RELEASE_INPUTS ?? '/opt/release-inputs';
  const target = fileURLToPath(new URL('../.artifacts/', import.meta.url));
  stageArtifacts(resolve(source), resolve(target));
  console.log('Verified release inputs', releases.map(entry => entry.name + '@' + entry.version).join(', '));
}
