# ever-module-repository-sea-orm

Bind a non-null text table and a transactional outbox to an open SeaORM pool. Enable `sqlite`, `postgres` or `mysql` explicitly. The application owns the pool, authorization, schema checks and migrations. Give each pool one host and clone that host for concurrent requests.

```rust
use ever_module_context::ExecutionContext;
use ever_module_repository_sea_orm::{Host, Scope, Error};
use sea_orm::DatabaseConnection;

async fn record(db: DatabaseConnection, who: &ExecutionContext) -> Result<(), Error> {
    let host = Host::new(db);
    let stock = host.bind("stock", Scope::Organization, &["body"])?;
    let outbox = host.bind_outbox("outbox", Scope::Organization)?;
    host.transaction(who, async |unit| {
        unit.insert(&stock, "item-1", &[("body", "ready")]).await?;
        unit.enqueue(&outbox, "event-1", r#"{"item":"item-1"}"#).await
    }).await
}
```

Register table names, scope and writable fields from trusted module declarations. Keep the host in the composition root. Pass only the active unit and intended bindings into module work. Never accept table declarations from a request. Validate the following requirements before admitting a writer.

- Each table uses non-null text keys `tenantId`, optional `organizationId` for organization scope, and `id`. Put these columns in the primary key. Use exact, case-sensitive equality without trailing-space padding. MySQL fixtures use `utf8mb4_0900_bin` and InnoDB. Use matching scope for the entity and its events.
- Use only non-null text storage for mapped fields. Caller-supplied values are bound parameters. Treat identifiers as opaque. The host stamps scope, the insert supplies the local ID separately and updates cannot change keys.
- Pass at least one filter branch. Conditions within a branch use AND and the branches use OR. Only a read accepts an empty branch for the current scope. Every mutation branch needs an explicit ID. Check the affected count before accepting a write.
- Provide the serialized event as `body` and its stable ID separately. The application serializes and validates the event, deduplicates deliveries and runs a separate relay. No network delivery occurs during commit.

Nested work takes the same mutable unit. Starting a new transaction inside the callback is rejected. Do not fork work that waits for a new transaction while the current one is open. Await all operations. A failed operation or a dropped in-flight database future prevents a successful commit even when the caller ignores the failure. SQLite transactions queue across host clones. Other pools and processes still rely on database locks.

Run `cargo test -p ever-module-repository-sea-orm --features sqlite` for the scoped SQLite fixture. The [shared cases](../../spec/repository-sea-orm/README.md) also run against the TypeScript repository contract.
