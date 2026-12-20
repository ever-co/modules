# @ever-co/nestjs-orm

Bind one host to one configured SQL driver. The host supplies an open data source, repository factories and a transactional outbox. No driver is imported at runtime. Install only the ORM used by the application.

```ts
import { createOrmHost, typeOrmDriver } from '@ever-co/nestjs-orm';

const host = createOrmHost({
  driver: typeOrmDriver(dataSource),
  outbox: { enqueue: (manager, event) => appendOutbox(manager, event) },
});
const stock = host.bind('organization', manager => stockAdapter(manager));

await host.transaction(context, async unit => {
  const repository = unit.repository(stock);
  await repository.insert({ id: itemId, name });
  await unit.enqueue(stockCreated);
});
```

For MikroORM pass `mikroOrmDriver(orm, 'sqlite')` with the actual dialect. This opens a fresh fork for every outer transaction. The other dialects are `postgres` and `mysql`. With TypeORM, disable synchronization, automatic migration execution and schema removal before opening the source. Run migrations separately. Both drivers borrow the connection. The application owns shutdown.

In NestJS import `OrmHostModule.forRoot(options)` or `OrmHostModule.forRootAsync({ imports, inject, useFactory })` and inject `ORM_HOST`. Register repositories once at startup. Factories receive only the current transaction's manager. Use that manager for every operation, including the outbox insert. Never dispatch an event to a broker inside this transaction. A relay reads committed rows and deduplicates by tenant and event ID.

The host snapshots the authenticated context before queueing. Each repository binding belongs to one host. Use `host.transaction(unit.context, nestedWork, unit)` to join a running transaction from the same call chain. Starting another transaction in that chain is rejected. Joining does not create a savepoint. Repositories expire when the outer callback ends. Await all work. A rejected repository or outbox call aborts the transaction even if its error was caught. Unfinished operations are drained before rollback.

SQLite uses a FIFO queue keyed by the connection object in the current process. Reuse the same connection identity and package instance across hosts. Database locking still handles other processes and connections. PostgreSQL and MySQL transactions use the host pool directly. Authorization, physical column mappings, uniqueness, constraint checks and affected-row policy belong to the application and its adapters.

## Declare scalar tables

```ts
import { defineEntityCatalog } from '@ever-co/nestjs-orm';

const [prices] = defineEntityCatalog([{
  table: 'price',
  scope: { level: 'tenant', tenant: 'tenantId' },
  columns: [
    { name: 'tenantId', type: 'varchar', nullable: false },
    { name: 'id', type: 'varchar', nullable: false },
    { name: 'amount', type: 'decimal', precision: 26, scale: 12, nullable: false },
    { name: 'enabled', type: 'boolean', nullable: false, default: true },
  ],
  primary: ['tenantId', 'id'], indexes: [], references: [],
}]);
```

Use `defineEntityMapping` for one module's declaration. At bootstrap pass all selected tables to `defineEntityCatalog` to resolve named references, including cycles. Targets must match a primary key or a unique index in the declared order with compatible storage types. Supply every referenced table even when its application feature is disabled. A missing target stops registration.

Use plain data with unqualified identifiers. Declare an explicit global, tenant or organization scope. Scope fields must exist and be non-null. Tenant scope needs one field. Organization scope needs two distinct fields. Scope metadata describes storage only. Bind repositories and enforce access through the authenticated host.

The catalog keeps physical column and key order, snapshots every declaration and freezes the result. It accepts boolean defaults and the `now` timestamp default. Declare a partial index with `where`: a non-empty conjunction of tests over columns the same mapping declares — `is-null`, `is-not-null`, and `eq`, `not-eq`, `in` or `not-in` against a literal of that column's storage type. `indexDdl` renders one declaration as the statement a migration must run, per dialect. Leave expression columns, generated columns, index methods such as `gin` or `ivfflat` and any null-distinctness option outside this mapping: the comparison reports them as differences. A partial unique index says nothing about the rows it excludes, so it is never a foreign-key target, and a dialect that cannot build the predicate is reported rather than rendered as the plain index that dialect would accept. Never discard such a constraint during a migration. The host resolves target classes, renders defaults for its dialect and checks the generated schema. The catalog executes no SQL and does not initialize an ORM.
