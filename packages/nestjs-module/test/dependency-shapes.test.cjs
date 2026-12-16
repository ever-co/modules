// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { buildModuleRegistry } = require('../dist/index.cjs');
function check(edges) {
  const names = edges.map((_, i) => 'part' + i);
  const manifests = edges.map((mask, i) => ({
    namespace: names[i], requires: names.filter((_, j) => mask & (1 << j)),
    permissions: [], features: [], entities: [], migrations: [], schema: '',
  }));
  // Remove every vertex whose prerequisites have already been satisfied.
  let seen = 0;
  for (let pass = 0; pass < edges.length; pass++) {
    edges.forEach((mask, i) => { if (!(mask & ~seen)) seen |= 1 << i; });
  }
  const build = rows => buildModuleRegistry(rows).modules.map(row => row.namespace);
  if (seen !== (1 << edges.length) - 1) {
    expect(() => build(manifests)).toThrow();
    expect(() => build([...manifests].reverse())).toThrow();
    return;
  }
  const ordered = build(manifests);
  expect(build([...manifests].reverse())).toEqual(ordered);
  expect([...ordered].sort()).toEqual([...names].sort());
  for (const row of manifests) {
    for (const dep of row.requires) expect(ordered.indexOf(dep)).toBeLessThan(ordered.indexOf(row.namespace));
  }
}

test.each([
  [0,1,1,6],
  [2,4,8,1],
  [6,8,8,0],
  [4,5,9,7],
  [8,9,10,3],
  [10,12,11,5],
  [12,13,0,2],
  [14,0,3,4],
  [2,1,2,7],
  [4,9,11,6],
].map(row => [row]))('resolve dependency masks %#', check);
test.each([
  [4,0,0],
  [4,1,1],
  [5,0,2],
  [5,2,3],
  [6,1,4],
  [7,3,5],
  [8,0,6],
  [9,4,7],
  [10,2,8],
  [11,5,9],
])('resolve %i plugins with shared node %i and cycle at %i', (n, shared, start) => {
  const edges = Array.from({length: n}, (_, i) => i === 0 ? 0 : (1 << (i - 1)) | (i > shared ? 1 << shared : 0));
  check(edges);
  edges[start] |= 1 << (n - 1);
  check(edges);
});
