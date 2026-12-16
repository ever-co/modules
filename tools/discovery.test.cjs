// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const directory = name => ({ name, isDirectory: () => true });
const file = name => ({ name, isDirectory: () => false });

test('stale branch outputs are ignored only in the absence of package source', async () => {
  const { onlyBuildOutputs } = await import('./workspace.mjs');
  expect(onlyBuildOutputs([])).toBe(true);
  expect(onlyBuildOutputs(['dist', 'node_modules', '.nx', 'coverage', 'target'].map(directory))).toBe(true);
  for (const entry of [directory('src'), directory('test'), file('dist'), file('package.json'), file('README.md')]) {
    expect(onlyBuildOutputs([directory('dist'), entry])).toBe(false);
  }
});
