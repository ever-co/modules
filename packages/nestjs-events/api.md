# API report

## dist/index.d.cts

```ts
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | {
  readonly [key: string]: JsonValue;
};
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
export declare const EVENT_PUBLISHER: unique symbol;
export declare const EVENT_OUTBOX: unique symbol;
export declare const REALTIME_PUBLISHER: unique symbol;
/** Snapshot host-issued identity, time and payload before crossing an asynchronous boundary. */
export declare function createEvent(metadata: EventMetadata, payload: JsonValue): DomainEvent;
```

## dist/index.d.ts

```ts
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | {
  readonly [key: string]: JsonValue;
};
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
export declare const EVENT_PUBLISHER: unique symbol;
export declare const EVENT_OUTBOX: unique symbol;
export declare const REALTIME_PUBLISHER: unique symbol;
/** Snapshot host-issued identity, time and payload before crossing an asynchronous boundary. */
export declare function createEvent(metadata: EventMetadata, payload: JsonValue): DomainEvent;
```
