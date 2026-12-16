# Scoped repository examples

The 13 entries in [rows.json](vectors/rows.json) share one local ID. Each scope lists the tenant and organization in that order. Insert the supplied body, then update the row in `t0` and `west` using an absent ID or the shared ID. Exactly one row changes. For each scope query by a missing body or the shared ID. Exactly one row is visible and its body equals `visible`. Verify lowercase and uppercase tenant IDs separately.

The Rust test uses a text binding and commits a corresponding outbox entry for each row. The TypeScript fixture maps each body to its existing name column. Both use a composite primary key and require both scope columns in every branch.
