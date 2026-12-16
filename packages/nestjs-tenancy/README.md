# @ever-co/nestjs-tenancy

Bind a repository to one trusted mapping. Use the organization level for tables with an organization key. The tenant level is only for tables whose entire scope is the tenant. A missing organization never widens the scope.

```ts
const stock = createScopedRepository('organization', stockAdapter);
const rows = await stock.find(authenticatedContext, [{ id: 'a' }, { sku: 'b' }]);
await stock.update(authenticatedContext, [{ id: 'a' }], { reserved: true });
```

The host authenticates the execution context and authorizes the operation before calling the repository. Never bind a table, scope level or field mapping from a request. Supply only the scalar fields this operation may use. Scope keys are reserved. The host still controls per-field permissions.

The adapter gets OR branches of ANDed equalities. Each branch carries the trusted scope. Use `[{}]` to read the current scope. An empty list is invalid. Mutations require an additional predicate in every branch. Writes must include data, and matching scope keys are stripped from updates. Only writes accept null. Unknown fields, accessors, expressions and nested values are rejected.

Bind values through the driver, preserve every predicate in a single statement and use exact, case-sensitive equality for scope IDs. Never drop zero, false or empty strings. Enforce scoped primary, unique and foreign keys in the database. Return materialized rows with their scope keys, including from insert. Check affected row counts and transaction outcomes in the caller.

This contract covers equality reads, inserts, updates and removes. Relations, upserts, locks, cross-organization operations and driver-specific model metadata need separate integration and conformance tests.
