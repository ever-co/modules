// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
const { createExecutionContext, EXECUTION_CONTEXT } = require('../dist/index.cjs');

describe('createExecutionContext', () => {
  const validInput = {
    tenantId: 't1',
    organizationId: 'o1',
    actor: { id: 'a1', kind: 'user' },
    permissions: ['read', 'write'],
    locale: 'en-us',
    correlationId: 'c1',
  };

  test('creates valid context with canonicalized locale and frozen permissions', () => {
    const ctx = createExecutionContext(validInput);
    expect(ctx.locale).toBe('en-US');
    expect(Object.isFrozen(ctx)).toBe(true);
    expect(Object.isFrozen(ctx.actor)).toBe(true);
    expect(ctx.actor).not.toBe(validInput.actor);
    expect(Object.isFrozen(validInput.actor)).toBe(false);
    expect(Object.isFrozen(ctx.permissions)).toBe(true);
    expect(ctx.permissions).toEqual(['read', 'write']);
    expect(ctx.organizationId).toBe('o1');
  });

  test('omits organizationId if absent', () => {
    const { organizationId, ...input } = validInput;
    const ctx = createExecutionContext(input);
    expect(ctx).not.toHaveProperty('organizationId');
  });

  test('deduplicates permissions preserving order', () => {
    const ctx = createExecutionContext({ ...validInput, permissions: ['a', 'b', 'a'] });
    expect(ctx.permissions).toEqual(['a', 'b']);
  });

  test('strips extra fields and keeps input writable', () => {
    const input = { ...validInput, extra: 'x' };
    const ctx = createExecutionContext(input);
    expect(ctx).not.toHaveProperty('extra');
    expect(() => { input.tenantId = 'changed'; }).not.toThrow();
  });

  test.each([
    ['context', null],
    ['actor', { ...validInput, actor: null }],
    ['organizationId', { ...validInput, organizationId: ' a' }],
    ['permissions', { ...validInput, permissions: Array(2) }],
    ['permissions', { ...validInput, permissions: ['te\nst'] }],
    ['tenantId', { ...validInput, tenantId: null }],
    ['tenantId', { ...validInput, tenantId: '' }],
    ['tenantId', { ...validInput, tenantId: ' t1 ' }],
    ['tenantId', { ...validInput, tenantId: 't\n1' }],
    ['actor.id', { ...validInput, actor: { ...validInput.actor, id: '' } }],
    ['actor.id', { ...validInput, actor: { ...validInput.actor, id: ' a1 ' } }],
    ['actor.kind', { ...validInput, actor: { ...validInput.actor, kind: 'invalid' } }],
    ['correlationId', { ...validInput, correlationId: '' }],
    ['correlationId', { ...validInput, correlationId: ' c1 ' }],
    ['permissions', { ...validInput, permissions: 'not-array' }],
    ['permissions', { ...validInput, permissions: [null] }],
    ['permissions', { ...validInput, permissions: [''] }],
    ['permissions', { ...validInput, permissions: [' read '] }],
    ['locale', { ...validInput, locale: 'en_US' }],
  ])('throws TypeError with field path for invalid %s', (path, input) => {
    expect(() => createExecutionContext(input)).toThrow(new TypeError(path));
  });

  test('isolates jobs with same actor across tenants', () => {
    const ctx1 = createExecutionContext({ ...validInput, tenantId: 't1' });
    const ctx2 = createExecutionContext({ ...validInput, tenantId: 't2' });
    expect(ctx1.tenantId).not.toBe(ctx2.tenantId);
    expect(ctx1.actor.id).toBe(ctx2.actor.id);
  });

  test('repeated calls produce equivalent contexts', () => {
    const ctx1 = createExecutionContext(validInput);
    const ctx2 = createExecutionContext(validInput);
    expect(ctx1).toEqual(ctx2);
  });

  test('does not broaden permissions', () => {
    const ctx = createExecutionContext({ ...validInput, permissions: ['read'] });
    expect(ctx.permissions).toEqual(['read']);
  });

  test('matches Symbol.for("@ever-co/nestjs-context/provider")', () => {
    expect(EXECUTION_CONTEXT).toBe(Symbol.for('@ever-co/nestjs-context/provider'));
  });
});
