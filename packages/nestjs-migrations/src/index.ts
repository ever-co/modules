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

function snapshot(records: readonly MigrationRecord[]): MigrationRecord[] {
  if (!Array.isArray(records)) throw new TypeError('Expected migration records');
  const ids = new Set<string>();
  const result: MigrationRecord[] = [];
  for (const { id, owner, timestamp, checksum } of records) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id) ||
        typeof owner !== 'string' || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(owner) ||
        !Number.isSafeInteger(timestamp) || timestamp <= 0 ||
        typeof checksum !== 'string' || !/^[a-f0-9]{64}$/.test(checksum)) {
      throw new TypeError('Invalid migration record');
    }
    if (ids.has(id)) throw new Error('Duplicate migration ID ' + id);
    ids.add(id);
    result.push(Object.freeze({ id, owner, timestamp, checksum }));
  }
  return result;
}

function registry(records: readonly MigrationRecord[]): readonly MigrationRecord[] {
  return Object.freeze(snapshot(records).sort((a, b) =>
    a.timestamp - b.timestamp || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
}

function verifiedPrefix(ordered: readonly MigrationRecord[], applied: readonly MigrationRecord[]): number {
  const history = snapshot(applied);
  for (const [i, actual] of history.entries()) {
    const expected = ordered[i];
    if (!expected || expected.id !== actual.id || expected.owner !== actual.owner ||
        expected.timestamp !== actual.timestamp || expected.checksum !== actual.checksum) {
      throw new Error('Migration history mismatch at position ' + (i + 1));
    }
  }
  return history.length;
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
  const ordered = registry(records);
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
