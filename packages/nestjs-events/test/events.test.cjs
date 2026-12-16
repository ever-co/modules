// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
const { createEvent } = require('../dist/index.cjs');

describe('createEvent', () => {
  const validMetadata = {
    scope: { tenantId: 't1', organizationId: 'o1' },
    eventId: 'e1',
    correlationId: 'c1',
    type: 'cart.created',
    version: 1,
    occurredAt: '2023-01-01T00:00:00.000Z'
  };
  const validPayload = { id: 1 };

  test('creates valid event', () => {
    const event = createEvent(validMetadata, validPayload);
    expect(event.scope.tenantId).toBe('t1');
    expect(event.scope.organizationId).toBe('o1');
    expect(event.eventId).toBe('e1');
    expect(event.type).toBe('cart.created');
    expect(event.version).toBe(1);
    expect(event.payload).toEqual(validPayload);
  });

  test('validates required fields', () => {
    expect(() => createEvent({ ...validMetadata, eventId: '' }, validPayload)).toThrow();
    expect(() => createEvent({ ...validMetadata, eventId: '  ' }, validPayload)).toThrow();
    expect(() => createEvent({ ...validMetadata, type: 'cart' }, validPayload)).toThrow();
    expect(() => createEvent({ ...validMetadata, type: 'Cart.Created' }, validPayload)).toThrow();
    expect(() => createEvent({ ...validMetadata, version: 0 }, validPayload)).toThrow();
    expect(() => createEvent({ ...validMetadata, version: 1.5 }, validPayload)).toThrow();
    expect(() => createEvent({ ...validMetadata, occurredAt: '2023-01-01' }, validPayload)).toThrow();
  });

  test('validates scope', () => {
    expect(() => createEvent({ ...validMetadata, scope: {} }, validPayload)).toThrow();
    expect(() => createEvent({ ...validMetadata, scope: { tenantId: '' } }, validPayload)).toThrow();
  });

  test('validates payload JSON safety', () => {
    const circular = {}; circular.self = circular;
    expect(() => createEvent(validMetadata, circular)).toThrow();
    expect(() => createEvent(validMetadata, { n: NaN })).toThrow();
    expect(() => createEvent(validMetadata, { n: Infinity })).toThrow();
  });

  test('freezes and clones data', () => {
    const payload = { a: { b: 1 } };
    const scope = { tenantId: 't1' };
    const event = createEvent({ ...validMetadata, scope }, payload);

    expect(Object.isFrozen(event.payload)).toBe(true);
    expect(Object.isFrozen(event.payload.a)).toBe(true);
    expect(Object.isFrozen(event.scope)).toBe(true);

    payload.a.b = 2;
    expect(event.payload.a.b).toBe(1);
  });

  test.each([
    { occurredAt: '2023-02-29T00:00:00.000Z' }, { occurredAt: '2023-01-01T00:00:00.000+01:00' },
    { correlationId: ' c' }, { type: 'cart..ready' }, { version: Number.MAX_SAFE_INTEGER + 1 },
    { scope: { tenantId: 'north', organizationId: '' } },
  ])('invalid metadata %j', patch => {
    expect(() => createEvent({ ...validMetadata, ...patch }, true)).toThrow();
  });

  test('never executes payload accessors or silently loses a field', () => {
    const read = jest.fn();
    const accessor = Object.defineProperty({}, 'value', { enumerable: true, get: read });
    for (const value of [accessor, { x: undefined }, { [Symbol()]: 'hidden' }, new Date(), new Map(),
      [undefined], [1n], Array(2), Object.assign([], { x: 'ignored' })]) {
      expect(() => createEvent(validMetadata, value)).toThrow(TypeError);
    }
    expect(read).not.toHaveBeenCalled();
  });

  test('repeated references and JSON keys survive round-trip without prototype mutation', () => {
    const row = JSON.parse('{"__proto__":{"id":"safe"},"constructor":"key"}');
    const event = createEvent(validMetadata, [row, row]);
    expect(event.payload).toEqual([row, row]);
    expect(Object.getPrototypeOf(event.payload[0])).toBe(Object.prototype);
    expect(Object.isFrozen(event.payload[1].__proto__)).toBe(true);
    expect(JSON.parse(JSON.stringify(event))).toEqual(event);
  });

  test('keeps buffers bounded and rejects cyclic arrays', () => {
    const deep = Array.from({ length: 70 }).reduce(a => [a], 1);
    expect(() => createEvent(validMetadata, deep)).toThrow(RangeError);
    const arr = [];
    arr.push(arr);
    expect(() => createEvent(validMetadata, arr)).toThrow(TypeError);
  });
});
