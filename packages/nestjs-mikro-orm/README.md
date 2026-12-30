# @ever-co/nestjs-mikro-orm

Bind one registered entity class or entity schema to a MikroORM transaction host. The application supplies the optional core peer and the chosen SQL driver. The adapter opens no connections and never synchronizes a schema. It accesses the manager supplied by the active unit of work. Its declaration surface only needs the host and tenancy contracts.

```ts
const stock = bindMikroOrmRepository(host, 'organization', {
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

The example assumes an authenticated context and a registered flat table with a tenant, organization and code as the primary key. Include all local key fields. Omit tenantId and organizationId from the writable fields. Use tenant scope only for tenant-wide tables. The host checks authorization separately. Keep the opaque binding and pass the live unit explicitly to nested work.

The binding verifies active transaction state and entity metadata. It re-reads inserts by every key property and bypasses the identity map on reads so that native updates and deletes are visible within the same transaction. Each OR branch carries the scope. Keys are immutable and caller-assigned. Duplicates fail.

Map scalar strings, lowercase hyphenated UUIDs, safe integers and booleans. Use a separate mapping for relations, embedded or computed fields, generated identifiers, custom column types and decimal conversions. Keep table-specific filters and lifecycle behavior under explicit application control. Do not mix pending managed changes to the same records with native writes.

Before adoption check the physical schema, constraints and case-sensitive identifier equality. For MySQL declare a binary collation on both scope properties. Metadata without that declaration fails closed. Test the actual driver against the same migration history.
