// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const read = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');

export function packages() {
  const seen = new Set();
  const result = [];
  for (const dir of ['packages', 'adapters']) {
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const folder = dir + '/' + entry.name;
      const manifest = JSON.parse(read(join(folder, 'package.json')));
      const { name, version, description } = manifest;
      if (!/^@ever-co\/[a-z][a-z0-9-]*$/.test(name) || !version || !description?.trim()) {
        throw new Error('Invalid package metadata in ' + folder);
      }
      if (seen.has(name)) throw new Error('Duplicate package name ' + name);
      seen.add(name);
      for (const required of ['README.md', 'CHANGELOG.md', 'src/index.ts']) {
        if (!existsSync(join(folder, required))) throw new Error(folder + ' missing ' + required);
      }
      result.push({ ...manifest, dir: folder, readmeRelPath: folder + '/README.md' });
    }
  }
  return result.sort((a, b) => a.name.localeCompare(b.name, 'en'));
}
