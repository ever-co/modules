# Catalog publication service

Register `manifest()` with the host's module registry. Configure a `CatalogService` with a transaction host, an adapter for the publication primitive and an access policy. Every operation requires an authenticated organization context and the `catalog.enabled` feature. Reads and listing decisions require `catalog.products.view`. Writes require `catalog.products.edit`.

```rust
use ever_module_catalog::{CatalogService, Command, Host, Rules, Result, ChangeResult};
use ever_module_context::ExecutionContext;
use ever_module_access::AccessPolicy;

async fn publish<H: Host, R: Rules, A: AccessPolicy>(
    service: &CatalogService<H, R, A>,
    ctx: &ExecutionContext,
    revision: &str,
) -> Result<ChangeResult> {
    use ever_module_catalog::{Change, Subject};
    service.change(ctx, &Command {
        subject: Subject { product_id: "item".into(), variant_id: None },
        expected_revision: revision.into(),
        changes: vec![Change {
            channel_id: "web".into(), status: "ACTIVE".into(), first_published_at: None,
        }],
    }).await
}
```

The [shared contract](../../spec/catalog/README.md) defines row ordering, revision checks and event contents. Map `Rules` to the publication primitive. Pass all channels to the listing decision. Use patch mode for a product and replacement mode for a variant. A present null variant ID is invalid. The service validates ownership and the returned plan before writing.

The host owns schema mappings and atomicity. Scope each load and channel query by tenant and organization. Load a consistent aggregate with its revision, including the requested variant's parent. Every writer that can change this aggregate must advance the same revision. Within `Transaction::write`, compare and change it atomically, returning `None` if another writer won. Stage all rows in that transaction. Enqueue through the supplied transaction without sending events externally. The service commits only after the enqueue succeeds. An unfinished transaction must roll back on drop, including cancellation. Reconcile an uncertain commit with a fresh read before retrying.

Supply a clock returning Unix milliseconds in UTC years 0000 through 9999 and a fresh event identifier for each change. The event uses the authenticated correlation and scope. No HTTP endpoints, tables or global providers are registered.
