# @ever-co/nestjs-testing

Compare physical schema snapshots in host integration tests. Capture both sides with the same dialect, driver and naming strategy.

```ts
import { assertSameSchema, diffSchemas } from '@ever-co/nestjs-testing';

const changes = diffSchemas(before, after);
assertSameSchema(before, after);
```

Supply table names, columns and named constraints from the actual databases. Include the complete type with precision, nullability and the database default expression. Represent an absent default as null. For constraints, preserve ordered columns and include foreign key targets and actions, index predicates, expressions, checks and dialect options in the definition. Use deterministic names for unnamed constraints. The host must normalize driver-specific representations and include every relevant table.

Table, column and constraint collection order is ignored. Composite member order is significant. Incomplete definitions and duplicate names throw. Diagnostics identify the object without disclosing SQL literals. This comparator reads no connection settings and applies no migrations. A match covers only the definitions supplied.

## Reading PostgreSQL tables

Use the same database version, search path, quoting and session settings on each side. Pass a host callback that executes one parameterized statement and returns the rows, for example on a dedicated PostgreSQL client.

```ts
import { assertSameSchema, readPostgresSchema } from '@ever-co/nestjs-testing';

const actual = await readPostgresSchema('public', ['items', 'prices'], async (sql, values) => {
  const result = await client.query(sql, values);
  return result.rows;
});
assertSameSchema(expected, actual);
```

Supply exact table names or `'all'` to include additional tables in the namespace. A list checks only those tables and requires them all to exist. An empty namespace is valid for a full scan. An absent namespace fails. Bind the callback to the migration transaction to check uncommitted DDL before recording its history.

The reader targets permanent, ordinary tables. It captures types including identity mode, generated mode and collation, column defaults or generation expressions, primary and unique constraints, checks, foreign keys and indexes. Index definitions preserve expressions, predicates and included columns. The ordered column list contains named members only. It rejects partitions, inherited and foreign tables, invalid indexes and unrecognized constraint kinds. A duplicate constraint and index name on one table cannot be represented and fails comparison.

The snapshot excludes views, sequence settings, domain and enum definitions, privileges, policies, triggers, storage details and column order. Compare those separately when relevant. Treat the results as sensitive, since they include expressions and defaults. Use the comparator's diagnostics in logs.

The [integration fixture](test/postgres-fixture.cjs) accepts the package exports and a query callback on one open transaction in a fresh disposable PostgreSQL database. Run it with a role that can create a schema there. Roll back in the caller's finally block.
