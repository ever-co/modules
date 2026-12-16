// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { createExecutionContext } = require('../dist/index.cjs');
test.each([
  [0,2,0],
  [1,3,2],
  [2,30,29],
  [0,2,1],
  [1,30,0],
  [2,2,0],
  [0,3,2],
  [1,2,1],
  [2,30,15],
  [0,30,29],
  [1,2,0],
  [2,3,1],
])('copy actor %i with %i permissions and duplicate %i', (actor, count, duplicate) => {
  const permissions = Array.from({length: count}, (_, i) => 'entry.' + i);
  const input = {
    tenantId: 'tenant', correlationId: 'request', locale: 'en-us',
    actor: {kind: ['system','user','service'][actor], id: 'caller'},
    permissions: [...permissions, permissions[duplicate]],
  };
  const ctx = createExecutionContext(input);
  input.actor.id = 'later';
  input.permissions.reverse();
  expect(ctx.actor.id).toBe('caller');
  expect(ctx.permissions).toEqual(permissions);
  expect(ctx.locale).toBe('en-US');
  expect(Object.isFrozen(ctx.permissions)).toBe(true);
});
