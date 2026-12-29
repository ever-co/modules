# ever-module-migrations

Validate a release against a database ledger before serving traffic. Keep release order independent of module initialization. The [shared examples](../../spec/migrations/README.md) include driver aliases, checksum drift and incomplete history.

Compare the reviewed inventory with files measured independently from immutable staging. Include the ledger entry file, executable code and every imported code or data file. Hash the raw bytes with SHA-256. Use case-sensitive paths relative to each migration directory with forward slashes. The host owns discovery, hashing and execution from the same verified snapshot. The comparison cannot detect an import omitted from both lists.

Use `run_verified_migrations` to check the entire release before acquiring a lease, even for an already applied release. It runs the verified plan under the lease and returns only the records committed during this call. `MigrationRunError::Preflight` means no lease was requested. `MigrationRunError::Execution` covers acquisition, ledger checks and execution. For an independent input check before loading code, call `verify_migration_inputs`.

```rust
use ever_module_migrations::{MigrationHost, MigrationInputs, MigrationRecord, MigrationRunError, run_verified_migrations};

async fn release(
    host: &mut impl MigrationHost,
    records: &[MigrationRecord],
    reviewed: &[MigrationInputs],
    staged: &[MigrationInputs],
) -> Result<Vec<MigrationRecord>, MigrationRunError> {
    run_verified_migrations(host, records, reviewed, staged).await
}
```

```rust
use ever_module_migrations::{MigrationInputFile, MigrationInputs, MigrationRecord, verify_migration_inputs};

let checksum = "a".repeat(64);
let seed = MigrationRecord::new("seed", "stock", 123, &checksum, &["stock"], Some(120))?;
let reviewed = MigrationInputs {
    id: "seed".into(), entry: "seed.sql".into(),
    files: vec![
        MigrationInputFile { path: "seed.sql".into(), checksum },
        MigrationInputFile { path: "units.json".into(), checksum: "b".repeat(64) },
    ],
};
let mut staged = reviewed.clone();
staged.files[1].checksum = "c".repeat(64);
assert!(verify_migration_inputs(&[seed], &[reviewed], &[staged]).is_err());
# Ok::<(),ever_module_migrations::MigrationError>(())
```

```rust
use ever_module_migrations::{MigrationRecord,migration_ledger,plan_migrations,quote_identifier_for};

let item = MigrationRecord::new("2026_stock", "stock", 123, &"a".repeat(64), &["stock"], Some(120))?;
assert_eq!(migration_ledger(&[item.clone()])?.owner_of_table("stock"), Some("stock"));
assert_eq!(plan_migrations(&[item.clone()], &[])?, vec![item]);
assert_eq!(quote_identifier_for("mysql","stock")?, "`stock`");
# Ok::<(),ever_module_migrations::MigrationError>(())
```

Every descriptor carries its claim: the tables it touches, and the rows it declared it may mutate. `migration_ledger` derives the table owners from those claims, and both `plan_migrations` and `run_migrations` run that check first, so a migration reaching into another product's table stops the release instead of being found later by an operator. The ledger is a view, never a second list to keep in step.

Only a release operator should call either runner. Existing `run_migrations` calls check the ledger only. Implement `MigrationHost` with an exclusive database-wide lock held by the returned `MigrationSession` until drop. On cancellation or errors, release the lock or retire its connection before returning it to a pool. Keep all reads and writes in that session. The host resolves migrations by original ID, verifies the implementation's SHA-256 digest and records the descriptor with its change. For engines with implicit DDL commits, provide recovery and explicit state checks before resuming.

The runner checks the actual ledger after every successful write. It never retries. It does not supply a database driver, verify the physical schema or handle application compatibility. Bind data through the driver and quote each schema and table name separately.
