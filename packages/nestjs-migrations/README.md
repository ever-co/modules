# @ever-co/nestjs-migrations

Use one migration plan for every enabled module in a database. Preserve original IDs and owners. Supply integer UTC epoch milliseconds and the lowercase SHA-256 digest of each reviewed implementation. Order is timestamp, then case-sensitive ASCII ID. Read the actual ledger in execution order. If existing history differs, stop and reconcile it before rollout. Never reorder or rewrite past entries.

```ts
const committed = await runVerifiedMigrations(
  release.migrations, release.inputs, staged.inputs, host,
);
const table = quoteIdentifierFor('postgres', schema) + '.' + quoteIdentifierFor('postgres', name);
```

A seed can import a data file that changes while the seed itself stays the same. Keep a reviewed `MigrationInputs` list with the release. For each migration include its ID, an `entry` path matching its ledger checksum, and `files` with a relative `path` and lowercase SHA-256 `checksum` for each input, including that entry. Include compiled code, imported code and data. Paths use forward slashes and are case sensitive.

Before loading migrations, independently enumerate and hash the staged files, including those for previously applied entries. Keep the files immutable through execution. The caller owns dependency discovery and hashing. An input omitted from both lists cannot be detected by comparison.

`runVerifiedMigrations` checks every input before asking the host for a lock. It runs the same frozen plan under that lock and returns only the records committed during this call. A mismatch rejects the call without touching the host, even on a restart or an already completed release. Use `verifyMigrationInputs` for a standalone input check and `planMigrations` for a read-only ledger check. Existing `runMigrations` calls check the ledger only.

Only the release operator runs migrations. Applications can use the pure plan to refuse an incompatible or incomplete schema. Check the physical schema and application compatibility separately. Quote each identifier independently and bind values through the driver.

Bind `MIGRATION_HOST` to an adapter whose `withLock` holds an exclusive database-wide lock through the last verification and releases it even on failure. The runner reads history again inside the lock. After every new commit it checks that exactly one expected record was appended. An interrupted release can resume from that committed prefix.

The host resolves implementations by ID and verifies their bytes before execution. Use one transaction for DDL and the ledger row when supported. On databases with implicit DDL commits, supply a resumable implementation with explicit state checks and recovery before retry. The runner cannot guarantee atomicity for such drivers. It never retries automatically.
