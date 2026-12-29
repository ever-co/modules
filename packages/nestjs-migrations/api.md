# API report

## dist/index.d.cts

```ts
export type MigrationDialect = 'postgres' | 'mysql' | 'sqlite';
export declare function migrationDialect(driver: string): MigrationDialect;
/** Quote one physical identifier. Pass the schema and table separately. */
export declare function quoteIdentifierFor(driver: string, name: string): string;
export interface MigrationRecord {
  /** Stable original identifier, independent of the current file path. */
  readonly id: string;
  readonly owner: string;
  readonly timestamp: number;
  /** SHA-256 of the reviewed migration bytes, as lowercase hex. */
  readonly checksum: string;
  /** Every table this migration touches, and so every table its owner owns. */
  readonly tables: readonly string[];
  /** Row mutations this migration declared it may use. */
  readonly budget: number;
}
export interface MigrationSession {
  /** Read committed descriptors in their actual execution order. */
  applied(): Promise<readonly MigrationRecord[]>;
  /** Resolve the known implementation by ID, verify its bytes, apply and persist this record. */
  applyAndRecord(record: MigrationRecord): Promise<void>;
}
export interface MigrationHost {
  /** Hold a database-wide lock for the entire callback and release it on every exit. */
  withLock<T>(callback: (session: MigrationSession) => Promise<T>): Promise<T>;
}
export declare const MIGRATION_HOST: unique symbol;
/** Table owners implied by the descriptors. A read-only view, never a second list to keep in step. */
export declare function tableOwners(records: readonly MigrationRecord[]): Readonly<Record<string, string>>;
/** Files resolved for one migration, relative to its immutable release directory. */
export interface MigrationInputs {
  readonly id: string;
  /** Path of the file whose SHA-256 is recorded in the ledger. */
  readonly entry: string;
  /** Include the entry, executable code and every runtime input. */
  readonly files: readonly {
    readonly path: string;
    readonly checksum: string;
  }[];
}
/** Compare a reviewed release with independently measured inputs before loading any migration. */
export declare function verifyMigrationInputs(records: readonly MigrationRecord[], reviewed: readonly MigrationInputs[], staged: readonly MigrationInputs[]): void;
/** Pure preflight. Never sort the database history to make it appear compatible. */
export declare function planMigrations(records: readonly MigrationRecord[], applied: readonly MigrationRecord[]): readonly MigrationRecord[];
/** For the release operator only. Return the entries newly committed during this run. */
export declare function runMigrations(records: readonly MigrationRecord[], host: MigrationHost): Promise<readonly MigrationRecord[]>;
/** Check every input before acquiring the lock, then run that same plan from immutable staging. */
export declare function runVerifiedMigrations(records: readonly MigrationRecord[], reviewed: readonly MigrationInputs[], staged: readonly MigrationInputs[], host: MigrationHost): Promise<readonly MigrationRecord[]>;
```

## dist/index.d.ts

```ts
export type MigrationDialect = 'postgres' | 'mysql' | 'sqlite';
export declare function migrationDialect(driver: string): MigrationDialect;
/** Quote one physical identifier. Pass the schema and table separately. */
export declare function quoteIdentifierFor(driver: string, name: string): string;
export interface MigrationRecord {
  /** Stable original identifier, independent of the current file path. */
  readonly id: string;
  readonly owner: string;
  readonly timestamp: number;
  /** SHA-256 of the reviewed migration bytes, as lowercase hex. */
  readonly checksum: string;
  /** Every table this migration touches, and so every table its owner owns. */
  readonly tables: readonly string[];
  /** Row mutations this migration declared it may use. */
  readonly budget: number;
}
export interface MigrationSession {
  /** Read committed descriptors in their actual execution order. */
  applied(): Promise<readonly MigrationRecord[]>;
  /** Resolve the known implementation by ID, verify its bytes, apply and persist this record. */
  applyAndRecord(record: MigrationRecord): Promise<void>;
}
export interface MigrationHost {
  /** Hold a database-wide lock for the entire callback and release it on every exit. */
  withLock<T>(callback: (session: MigrationSession) => Promise<T>): Promise<T>;
}
export declare const MIGRATION_HOST: unique symbol;
/** Table owners implied by the descriptors. A read-only view, never a second list to keep in step. */
export declare function tableOwners(records: readonly MigrationRecord[]): Readonly<Record<string, string>>;
/** Files resolved for one migration, relative to its immutable release directory. */
export interface MigrationInputs {
  readonly id: string;
  /** Path of the file whose SHA-256 is recorded in the ledger. */
  readonly entry: string;
  /** Include the entry, executable code and every runtime input. */
  readonly files: readonly {
    readonly path: string;
    readonly checksum: string;
  }[];
}
/** Compare a reviewed release with independently measured inputs before loading any migration. */
export declare function verifyMigrationInputs(records: readonly MigrationRecord[], reviewed: readonly MigrationInputs[], staged: readonly MigrationInputs[]): void;
/** Pure preflight. Never sort the database history to make it appear compatible. */
export declare function planMigrations(records: readonly MigrationRecord[], applied: readonly MigrationRecord[]): readonly MigrationRecord[];
/** For the release operator only. Return the entries newly committed during this run. */
export declare function runMigrations(records: readonly MigrationRecord[], host: MigrationHost): Promise<readonly MigrationRecord[]>;
/** Check every input before acquiring the lock, then run that same plan from immutable staging. */
export declare function runVerifiedMigrations(records: readonly MigrationRecord[], reviewed: readonly MigrationInputs[], staged: readonly MigrationInputs[], host: MigrationHost): Promise<readonly MigrationRecord[]>;
```
