# @ever-co/nestjs-typeorm

Register a flat TypeORM entity on a transaction host. Install the TypeORM peer in hosts that use this binding. The package loads no driver, initializes no connection and never registers entities or runs migrations. Set up the database, schema and outbox first.

```ts
const stock = bindTypeOrmRepository(host, 'organization', {
  entity: Stock,
  fields: ['code', 'quantity'],
});
await host.transaction(context, async unit => {
  const repository = unit.repository(stock);
  await repository.insert({ code: 'A', quantity: 3 });
  const [stored] = await repository.find([{ code: 'A' }]);
  if (stored?.quantity !== 3) throw new Error('Unexpected quantity');
  await repository.update([{ code: 'A' }, { code: 'B' }], { quantity: 5 });
});
```

The binding checks each mapped field on reads and when it reloads an inserted row. For example, SQLite can store an integer that loses precision when a driver returns it as a JavaScript number. An invalid mapped value rejects the operation. Let the error propagate so the transaction rolls back. Before upgrading, check existing rows and use an exact representation for values outside the safe integer range. These checks cannot recover precision already lost in storage.

The example assumes a TypeORM host with an organization-scoped Stock entity, a composite primary key of tenantId, organizationId and code, and an integer quantity. Supply an authenticated context. Enforce permissions separately. For tenant-wide tables omit the organization key and choose `tenant`. Only give services the opaque binding.

The binding snapshots field names at registration and checks driver metadata inside each transaction. It requires a flat, standalone table with explicit, immutable, caller-assigned keys. Include all local key fields. Omit tenantId and organizationId from the writable field list. The host stamps every filter branch and insert. Re-reads use the entire key. Inserts fail on conflicts. Updates and deletes report the driver's affected count or fail if unavailable.

Use string, text, varchar, UUID, boolean or integer columns for mapped values. UUID fields accept lowercase, hyphenated values only. Number columns accept safe integers only. Keep decimal calculations and conversion outside this binding. Relations, transformed, generated, embedded and computed fields require a different mapping. Soft-delete entities are excluded. Use a separate binding for other persistence policies.

Check the physical primary key, scope collation and all referencing columns against migration metadata before adoption. MySQL scope metadata must specify a binary collation. The database must compare opaque identifiers exactly. The metadata check cannot inspect an existing database or prove that migrations ran. Verify database constraints, including tenant-scoped unique keys, independently.
