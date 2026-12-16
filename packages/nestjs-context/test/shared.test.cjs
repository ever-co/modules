// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { createExecutionContext } = require('../dist/index.cjs');
const rows = require('../../../spec/context/vectors/context.json');

test.each(rows)('shared execution context %#', ({ input, expected, error }) => {
  if (error) {
    expect(() => createExecutionContext(input)).toThrow(new TypeError(error));
  } else {
    const actual = createExecutionContext(input);
    expect(actual).toStrictEqual(expected);
    for (const part of [actual, actual.actor, actual.permissions]) expect(Object.isFrozen(part)).toBe(true);
  }
});
