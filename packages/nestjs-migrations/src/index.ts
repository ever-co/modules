// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

export type MigrationDialect = 'postgres' | 'mysql' | 'sqlite';

export function migrationDialect(driver: string): MigrationDialect {
  switch (driver) {
    case 'postgres':
    case 'postgresql': return 'postgres';
    case 'mysql':
    case 'mariadb': return 'mysql';
    case 'sqlite':
    case 'better-sqlite3': return 'sqlite';
    default: throw new TypeError('Unsupported migration driver');
  }
}

/** Quote one physical identifier. Pass the schema and table separately. */
export function quoteIdentifierFor(driver: string, name: string): string {
  const quote = migrationDialect(driver) === 'mysql' ? '`' : '"';
  if (typeof name !== 'string' || name.trim() !== name || !name || /[.\x00-\x1f\x7f]/u.test(name)) {
    throw new TypeError('Invalid SQL identifier');
  }
  return quote + name.replaceAll(quote, quote + quote) + quote;
}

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

export const MIGRATION_HOST = Symbol.for('@ever-co/nestjs-migrations/host');

const utf8 = new TextEncoder();

// Rust sorts table names by their UTF-8 bytes. JS string order differs for supplementary characters.
function compareBytes(left: Uint8Array, right: Uint8Array): number {
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const delta = left[i]! - right[i]!;
    if (delta !== 0) return delta;
  }
  return left.length - right.length;
}

function snapshot(records: readonly MigrationRecord[]): MigrationRecord[] {
  if (!Array.isArray(records)) throw new TypeError('Expected migration records');
  const ids = new Set<string>();
  const result: MigrationRecord[] = [];
  for (const { id, owner, timestamp, checksum, tables, budget } of records) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id) ||
        typeof owner !== 'string' || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(owner) ||
        !Number.isSafeInteger(timestamp) || timestamp <= 0 ||
        typeof checksum !== 'string' || !/^[a-f0-9]{64}$/.test(checksum)) {
      throw new TypeError('Invalid migration record');
    }
    if (!Array.isArray(tables) || tables.length === 0) {
      throw new TypeError('Migration ' + id + ' claims no table');
    }
    const names = new Map<string, Uint8Array>();
    for (const table of tables) {
      if (typeof table !== 'string' || !table || table.length > 63 || table.trim() !== table ||
          /[.\x00-\x1f\x7f\ud800-\udfff]/u.test(table)) {
        throw new TypeError('Invalid SQL identifier in migration ' + id);
      }
      const bytes = utf8.encode(table);
      if (bytes.length > 63) throw new TypeError('Invalid SQL identifier in migration ' + id);
      names.set(table, bytes);
    }
    if (budget === null || budget === undefined) {
      throw new TypeError('Migration ' + id + ' declares no budget');
    }
    if (!Number.isSafeInteger(budget) || budget <= 0) {
      throw new TypeError('Migration ' + id + ' declares a bad budget');
    }
    if (ids.has(id)) throw new Error('Duplicate migration ID ' + id);
    ids.add(id);
    result.push(Object.freeze({
      id, owner, timestamp, checksum, budget,
      tables: Object.freeze([...names].sort((a, b) => compareBytes(a[1], b[1])).map(([name]) => name)),
    }));
  }
  return result;
}

function registry(records: readonly MigrationRecord[]): readonly MigrationRecord[] {
  const ordered = snapshot(records);
  assertOneOwnerPerTable(ordered);
  return Object.freeze(ordered.sort((a, b) =>
    a.timestamp - b.timestamp || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
}

function assertOneOwnerPerTable(ordered: readonly MigrationRecord[]): void {
  const owners = new Map<string, string>();
  for (const { id, owner, tables } of ordered) {
    for (const table of tables) {
      const known = owners.get(table);
      if (known !== undefined && known !== owner) {
        throw new Error(`Migration ${id} claims ${table}, already owned by ${known}`);
      }
      owners.set(table, owner);
    }
  }
}

/** Table owners implied by the descriptors. A read-only view, never a second list to keep in step. */
export function tableOwners(records: readonly MigrationRecord[]): Readonly<Record<string, string>> {
  const ordered = snapshot(records);
  assertOneOwnerPerTable(ordered);
  const owners: Record<string, string> = Object.create(null);
  for (const { owner, tables } of ordered) {
    for (const table of tables) owners[table] = owner;
  }
  return Object.freeze(owners);
}

// `snapshot` sorts and de-duplicates both sides, so claims of one migration compare element by
// element: a ledger row that dropped, renamed or added a table is not the migration that ran.
function verifiedPrefix(ordered: readonly MigrationRecord[], applied: readonly MigrationRecord[]): number {
  const history = snapshot(applied);
  for (const [i, actual] of history.entries()) {
    const expected = ordered[i];
    if (!expected || expected.id !== actual.id || expected.owner !== actual.owner ||
        expected.timestamp !== actual.timestamp || expected.checksum !== actual.checksum ||
        expected.budget !== actual.budget ||
        expected.tables.length !== actual.tables.length ||
        expected.tables.some((table, index) => table !== actual.tables[index])) {
      throw new Error('Migration history mismatch at position ' + (i + 1));
    }
  }
  return history.length;
}

/** Files resolved for one migration, relative to its immutable release directory. */
export interface MigrationInputs {
  readonly id: string;
  /** Path of the file whose SHA-256 is recorded in the ledger. */
  readonly entry: string;
  /** Include the entry, executable code and every runtime input. */
  readonly files: readonly { readonly path: string; readonly checksum: string }[];
}

function inventory(records: readonly MigrationRecord[], inputs: readonly MigrationInputs[]) {
  if (!Array.isArray(inputs) || inputs.length !== records.length) {
    throw new TypeError('Expected one input set per migration');
  }
  const remaining = new Map(records.map(record => [record.id, record.checksum]));
  const result = new Map<string, { entry: string; files: Map<string, string> }>();
  for (const { id, entry, files } of inputs) {
    const expected = remaining.get(id);
    if (expected === undefined || !Array.isArray(files)) throw new TypeError('Invalid migration input set');
    remaining.delete(id);
    const hashes = new Map<string, string>();
    for (const { path, checksum } of files) {
      if (typeof path !== 'string' || /[:\\\x00-\x1f\x7f\ud800-\udfff]/u.test(path) ||
          path.split('/').some(part => !part || part === '.' || part === '..') || hashes.has(path) ||
          typeof checksum !== 'string' || !/^[a-f0-9]{64}$/.test(checksum)) {
        throw new TypeError('Invalid input file for migration ' + id);
      }
      hashes.set(path, checksum);
    }
    if (hashes.get(entry) !== expected) throw new Error('Migration entry mismatch for ' + id);
    result.set(id, { entry, files: hashes });
  }
  return result;
}

/** Compare a reviewed release with independently measured inputs before loading any migration. */
export function verifyMigrationInputs(
  records: readonly MigrationRecord[], reviewed: readonly MigrationInputs[], staged: readonly MigrationInputs[],
): void {
  verifiedPlan(records, reviewed, staged);
}

function verifiedPlan(
  records: readonly MigrationRecord[], reviewed: readonly MigrationInputs[], staged: readonly MigrationInputs[],
): readonly MigrationRecord[] {
  const ordered = registry(records);
  const approved = inventory(ordered, reviewed);
  const actual = inventory(ordered, staged);
  for (const [id, { entry, files }] of approved) {
    const candidate = actual.get(id)!;
    if (candidate.entry !== entry || candidate.files.size !== files.size) {
      throw new Error('Migration input mismatch for ' + id);
    }
    for (const [path, checksum] of files) {
      if (candidate.files.get(path) !== checksum) throw new Error('Migration input mismatch for ' + id);
    }
  }
  return ordered;
}

/** Pure preflight. Never sort the database history to make it appear compatible. */
export function planMigrations(
  records: readonly MigrationRecord[], applied: readonly MigrationRecord[],
): readonly MigrationRecord[] {
  const ordered = registry(records);
  return Object.freeze(ordered.slice(verifiedPrefix(ordered, applied)));
}

/** For the release operator only. Return the entries newly committed during this run. */
export async function runMigrations(
  records: readonly MigrationRecord[], host: MigrationHost,
): Promise<readonly MigrationRecord[]> {
  return executePlan(registry(records), host);
}

/** Check every input before acquiring the lock, then run that same plan from immutable staging. */
export async function runVerifiedMigrations(
  records: readonly MigrationRecord[], reviewed: readonly MigrationInputs[], staged: readonly MigrationInputs[],
  host: MigrationHost,
): Promise<readonly MigrationRecord[]> {
  return executePlan(verifiedPlan(records, reviewed, staged), host);
}

function executePlan(
  ordered: readonly MigrationRecord[], host: MigrationHost,
): Promise<readonly MigrationRecord[]> {
  return host.withLock(async session => {
    const start = verifiedPrefix(ordered, await session.applied());
    const pending = Object.freeze(ordered.slice(start));
    for (const [index, record] of pending.entries()) {
      await session.applyAndRecord(record);
      if (verifiedPrefix(ordered, await session.applied()) !== start + index + 1) {
        throw new Error('Expected exactly one committed migration after ' + record.id);
      }
    }
    return pending;
  });
}
