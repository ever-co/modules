# API report

## dist/index.d.cts

```ts
export interface Column {
  readonly name: string;
  readonly type: string;
  readonly nullable: boolean;
  readonly defaultSql: string | null;
}
export type ConstraintKind = 'primary' | 'unique' | 'foreign' | 'index' | 'check';
export interface Constraint {
  readonly name: string;
  readonly kind: ConstraintKind;
  readonly columns: readonly string[];
  /** Include targets, actions, predicates, expressions and dialect-specific options. */
  readonly definition: string;
}
export interface Table {
  readonly name: string;
  readonly columns: readonly Column[];
  readonly constraints: readonly Constraint[];
}
export type Schema = readonly Table[];
/** Compare normalized physical definitions. Keep SQL literals out of diagnostics. */
export declare function diffSchemas(expected: Schema, actual: Schema): readonly string[];
export declare function assertSameSchema(expected: Schema, actual: Schema): void;
/** Read one explicit set of ordinary PostgreSQL tables through a host query returning rows. */
export declare function readPostgresSchema(namespace: string, tables: 'all' | readonly string[], query: (sql: string, values: [string, string[] | null]) => Promise<unknown>): Promise<Schema>;
```

## dist/index.d.ts

```ts
export interface Column {
  readonly name: string;
  readonly type: string;
  readonly nullable: boolean;
  readonly defaultSql: string | null;
}
export type ConstraintKind = 'primary' | 'unique' | 'foreign' | 'index' | 'check';
export interface Constraint {
  readonly name: string;
  readonly kind: ConstraintKind;
  readonly columns: readonly string[];
  /** Include targets, actions, predicates, expressions and dialect-specific options. */
  readonly definition: string;
}
export interface Table {
  readonly name: string;
  readonly columns: readonly Column[];
  readonly constraints: readonly Constraint[];
}
export type Schema = readonly Table[];
/** Compare normalized physical definitions. Keep SQL literals out of diagnostics. */
export declare function diffSchemas(expected: Schema, actual: Schema): readonly string[];
export declare function assertSameSchema(expected: Schema, actual: Schema): void;
/** Read one explicit set of ordinary PostgreSQL tables through a host query returning rows. */
export declare function readPostgresSchema(namespace: string, tables: 'all' | readonly string[], query: (sql: string, values: [string, string[] | null]) => Promise<unknown>): Promise<Schema>;
```
