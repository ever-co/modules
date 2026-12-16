# ever-module-events

Take a scoped event snapshot before handing it to a plugin. Inject an `EventPublisher`, an `EventOutbox<Tx>` or a `RealtimePublisher`. Each port supports runtime selection and preserves the host's error type.

```rust
use ever_module_events::{DomainEvent, EventMetadata, EventScope};
use serde_json::json;

let event = DomainEvent::new(EventMetadata {
    scope: EventScope { tenant_id: "north".into(), organization_id: None },
    event_id: "evt-1".into(), correlation_id: "run-1".into(),
    event_type: "basket.opened".into(), version: 1,
    occurred_at: "2026-01-01T00:00:00.000Z".into(),
}, &json!({"items": []}))?;
assert_eq!(event.metadata().version, 1);
# Ok::<(), Box<dyn std::error::Error>>(())
```

[Event contract](../../spec/events/README.md)

The host supplies trusted identity and time. Validate the incoming size before decoding JSON. Use strings for exact amounts and integers outside the safe range. The event stores a copy after validation. The publisher does no implicit transaction management.
