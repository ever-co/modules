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
