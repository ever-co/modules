# ever-module-migrations

Validate a release against a database ledger before serving traffic. Keep release order independent of module initialization. The [shared examples](../../spec/migrations/README.md) include driver aliases, checksum drift and incomplete history.

```rust
use ever_module_migrations::{MigrationRecord,migration_ledger,plan_migrations,quote_identifier_for};

let item = MigrationRecord::new("2026_stock", "stock", 123, &"a".repeat(64), &["stock"], Some(120))?;
assert_eq!(migration_ledger(&[item.clone()])?.owner_of_table("stock"), Some("stock"));
assert_eq!(plan_migrations(&[item.clone()], &[])?, vec![item]);
assert_eq!(quote_identifier_for("mysql","stock")?, "`stock`");
# Ok::<(),ever_module_migrations::MigrationError>(())
```

Every descriptor carries its claim: the tables it touches, and the rows it declared it may mutate. `migration_ledger` derives the table owners from those claims, and both `plan_migrations` and `run_migrations` run that check first, so a migration reaching into another product's table stops the release instead of being found later by an operator. The ledger is a view, never a second list to keep in step.

Only a release operator should call `run_migrations`. Implement `MigrationHost` with an exclusive database-wide lock held by the returned `MigrationSession` until drop. On cancellation or errors, release the lock or retire its connection before returning it to a pool. Keep all reads and writes in that session. The host resolves migrations by original ID, verifies the implementation's SHA-256 digest and records the descriptor with its change. For engines with implicit DDL commits, provide recovery and explicit state checks before resuming.

The runner checks the actual ledger after every successful write. It never retries. It does not supply a database driver, verify the physical schema or handle application compatibility. Bind data through the driver and quote each schema and table name separately.
