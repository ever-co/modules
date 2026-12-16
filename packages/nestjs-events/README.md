# @ever-co/nestjs-events

The host supplies identifiers, authenticated tenant scope and an ISO UTC timestamp with milliseconds. Event types have at least two dot-separated lowercase segments. The payload must be plain JSON with finite numbers and at most 64 nested containers and 100,000 values. Represent exact decimal amounts as strings.

```ts
const event = createEvent({
  scope: { tenantId: actor.tenantId },
  eventId: ids.next(), correlationId: actor.correlationId,
  occurredAt: clock.now().toISOString(), type: 'stock.reserved', version: 1,
}, { reservationId });

await outbox.enqueue(transaction, event);
```

Bind `EVENT_OUTBOX` to an adapter that appends the event within the same transaction as the state change. After commit, the relay calls `EVENT_PUBLISHER` and retries with the original event ID. Deduplicate deliveries by tenant and event ID. Bind `REALTIME_PUBLISHER` only where the host checks subscriber scope and permissions. Never trust a client-supplied tenant ID. Delivery, persistence and authorization belong to the host.
