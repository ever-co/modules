# @ever-co/nestjs-testing

Compare physical schema snapshots in host integration tests. Capture both sides with the same dialect, driver and naming strategy.

```ts
import { assertSameSchema, diffSchemas } from '@ever-co/nestjs-testing';

const changes = diffSchemas(before, after);
assertSameSchema(before, after);
```

Supply table names, columns and named constraints from the actual databases. Include the complete type with precision, nullability and the database default expression. Represent an absent default as null. For constraints, preserve ordered columns and include foreign key targets and actions, index predicates, expressions, checks and dialect options in the definition. Use deterministic names for unnamed constraints. The host must normalize driver-specific representations and include every relevant table.

Table, column and constraint collection order is ignored. Composite member order is significant. Incomplete definitions and duplicate names throw. Diagnostics identify the object without disclosing SQL literals. This comparator reads no connection settings and applies no migrations. A match covers only the definitions supplied.
