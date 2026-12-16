# ever-module-context

Build one immutable value from an authenticated request or job. Pass only a reference to the modules handling that work. The host owns authentication and authorization. A system actor does not gain any permissions automatically.

```rust
use ever_module_context::{ActorInput, ContextInput, ExecutionContext, ContextError};

let ctx = ExecutionContext::try_from(ContextInput {
    tenant_id: "tenant-1".into(),
    organization_id: None,
    actor: ActorInput { id: "worker-1".into(), kind: "service".into() },
    permissions: vec!["stock.read".into()],
    locale: "en-us".into(),
    correlation_id: "job-1".into(),
})?;
assert_eq!(ctx.locale(), "en-US");
assert!(ctx.organization_id().is_none());
# Ok::<(), ContextError>(())
```

Deserialize external data into `ContextInput` and validate it with `try_from`. Supply authority fields only from a trusted host. Reject an absent organization where the selected operation requires one. Use the same context for the transaction and its events.

Serde represents the camelCase wire fields. ICU4X parses locale identifiers and canonicalizes aliases. [Shared examples](https://github.com/ever-co/modules/tree/develop/spec/context) exercise both implementations.
