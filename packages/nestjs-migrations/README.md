# @ever-co/nestjs-migrations

Use one migration plan for every enabled module in a database. Preserve original IDs and owners. Supply integer UTC epoch milliseconds and the lowercase SHA-256 digest of each reviewed implementation. Order is timestamp, then case-sensitive ASCII ID. Read the actual ledger in execution order. If existing history differs, stop and reconcile it before rollout. Never reorder or rewrite past entries.

```ts
const pending = planMigrations(release.migrations, await history.read());
if (pending.length) await runMigrations(release.migrations, host);
const table = quoteIdentifierFor('postgres', schema) + '.' + quoteIdentifierFor('postgres', name);
```

Only the release operator runs migrations. Applications can use the pure plan to refuse an incompatible or incomplete schema. Check the physical schema and application compatibility separately. Quote each identifier independently and bind values through the driver.

Bind `MIGRATION_HOST` to an adapter whose `withLock` holds an exclusive database-wide lock through the last verification and releases it even on failure. The runner reads history again inside the lock. After every new commit it checks that exactly one expected record was appended. An interrupted release can resume from that committed prefix.

The host resolves implementations by ID and verifies their bytes before execution. Use one transaction for DDL and the ledger row when supported. On databases with implicit DDL commits, supply a resumable implementation with explicit state checks and recovery before retry. The runner cannot guarantee atomicity for such drivers. It never retries automatically.
