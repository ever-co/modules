// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { createEvent } = require('../dist/index.cjs');
const { metadata, rows, payloads, limits } = require('../../../spec/events/vectors/events.json');

test.each(rows)('shared metadata %#', ({ patch, valid }) => {
  const input = { ...metadata, ...patch };
  const make = () => createEvent(input, null);
  if (valid) expect(make()).toEqual({ ...input, payload: null });
  else expect(make).toThrow(TypeError);
});
test.each(payloads.map(value => [value]))('shared payload %#', value => {
  expect(JSON.parse(JSON.stringify(createEvent(metadata, value)))).toEqual({ ...metadata, payload: value });
});
test.each(limits)('shared payload limit %#', ({ depth, width, valid }) => {
  let payload = width ? Array(width).fill(null) : null;
  for (let i = 0; i < depth; i++) payload = [payload];
  const make = () => createEvent(metadata, payload);
  if (valid) expect(make).not.toThrow();
  else expect(make).toThrow(RangeError);
});
