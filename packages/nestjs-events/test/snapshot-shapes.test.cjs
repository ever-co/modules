// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { createEvent } = require('../dist/index.cjs');
const { metadata } = require('../../../spec/events/vectors/events.json');
test.each([
  [15,1,0],
  [14,2,1],
  [13,3,2],
  [12,4,3],
  [11,5,4],
  [10,6,5],
  [9,7,6],
  [8,8,7],
  [7,8,6],
  [6,8,5],
  [5,8,4],
  [4,8,3],
])('detach width %i depth %i index %i', (width, depth, index) => {
  const leaves = Array.from({length: width}, (_, value) => ({value}));
  let input = leaves;
  for (let i = 0; i < depth; i++) input = {children: input};
  const before = structuredClone(input);
  const event = createEvent(metadata, input);
  leaves[index].value = -1;
  leaves.reverse();
  expect(event.payload).toEqual(before);
  let snapshot = event.payload;
  for (let i = 0; i < depth; i++) {
    expect(Object.isFrozen(snapshot)).toBe(true);
    snapshot = snapshot.children;
  }
  expect(Object.isFrozen(snapshot[index])).toBe(true);
});
