// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { CheckFailure } = require('../dist/index.cjs');

test.each(['timeout', 'unreachable', 'refused', 'unreadable', 'failed'])('a failure holds its category %s alone', (reason) => {
  const failure = new CheckFailure(reason);
  expect(failure).toBeInstanceOf(Error);
  expect(failure.reason).toBe(reason);
  expect(failure.message).toBe('Content check failed: ' + reason);
  expect(String(failure)).toBe('CheckFailure: Content check failed: ' + reason);
});
