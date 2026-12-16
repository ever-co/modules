// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

export type JsonValue = null | boolean | number | string | readonly JsonValue[] |
  { readonly [key: string]: JsonValue };

export interface EventScope {
  readonly tenantId: string;
  readonly organizationId?: string;
}

export interface EventMetadata {
  readonly scope: EventScope;
  readonly eventId: string;
  readonly correlationId: string;
  readonly type: string;
  readonly version: number;
  readonly occurredAt: string;
}

export interface DomainEvent extends EventMetadata {
  readonly payload: JsonValue;
}

export interface EventPublisher {
  publish(event: DomainEvent): Promise<void>;
}

/** Enqueue in the same transaction that writes the corresponding state. */
export interface EventOutbox<Transaction> {
  enqueue(transaction: Transaction, event: DomainEvent): Promise<void>;
}

/** The host authorizes subscribers in the scope of each event. */
export interface RealtimePublisher {
  notify(event: DomainEvent): Promise<void>;
}

export const EVENT_PUBLISHER = Symbol.for('@ever-co/nestjs-events/publisher');
export const EVENT_OUTBOX = Symbol.for('@ever-co/nestjs-events/outbox');
export const REALTIME_PUBLISHER = Symbol.for('@ever-co/nestjs-events/realtime');

function id(value: string): string {
  if (typeof value !== 'string' || !value || value.trim() !== value || /\p{Cc}/u.test(value)) {
    throw new TypeError('Expected an identifier');
  }
  return value;
}

function copyPayload(input: JsonValue): JsonValue {
  const ancestors = new Set<object>();
  let count = 0;
  function copy(value: JsonValue): JsonValue {
    if (++count > 100_000 || ancestors.size > 64) throw new RangeError('Event payload exceeds limits');
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value !== 'object' || ancestors.has(value)) throw new TypeError('Invalid event payload');
    ancestors.add(value);
    const array = Array.isArray(value);
    const proto = Object.getPrototypeOf(value);
    if (!array && proto !== Object.prototype && proto !== null) throw new TypeError('Expected a plain object');
    const entries: [string, JsonValue][] = [];
    for (const key of Reflect.ownKeys(value)) {
      if (array && key === 'length') continue;
      const desc = Object.getOwnPropertyDescriptor(value, key);
      if (typeof key !== 'string' || !desc?.enumerable || !('value' in desc) ||
          (array && key !== String(entries.length))) throw new TypeError('Expected plain JSON data');
      entries.push([key, copy(desc.value)]);
    }
    ancestors.delete(value);
    if (array) {
      if (entries.length !== value.length) throw new TypeError('Sparse array');
      return Object.freeze(entries.map(([, item]) => item));
    }
    return Object.freeze(Object.fromEntries(entries));
  }
  return copy(input);
}

/** Snapshot host-issued identity, time and payload before crossing an asynchronous boundary. */
export function createEvent(metadata: EventMetadata, payload: JsonValue): DomainEvent {
  const { scope, eventId, correlationId, type, version, occurredAt } = metadata;
  const { tenantId, organizationId } = scope;
  if (typeof type !== 'string' || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*)+$/.test(type)) {
    throw new TypeError('Invalid event type');
  }
  if (!Number.isSafeInteger(version) || version < 1) throw new TypeError('Invalid event version');
  if (typeof occurredAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(occurredAt) ||
      !Number.isFinite(Date.parse(occurredAt)) || new Date(occurredAt).toISOString() !== occurredAt) {
    throw new TypeError('Invalid UTC timestamp');
  }
  return Object.freeze({
    scope: Object.freeze({ tenantId: id(tenantId),
      ...(organizationId === undefined ? {} : { organizationId: id(organizationId) }) }),
    eventId: id(eventId), correlationId: id(correlationId), type, version, occurredAt, payload: copyPayload(payload),
  });
}
