// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

/** Storage metadata for ordinary scalar tables. The ORM adapter resolves names during bootstrap. */
interface Field {
  readonly name: string;
  readonly nullable: boolean;
}

export type StorageColumn = Field & (
  | { readonly type: 'varchar'; readonly length?: number }
  | { readonly type: 'integer' | 'text' }
  // A document column, spelled with the names the host already writes in production:
  // `packages/core/src/lib/core/decorators/entity/json-column.decorator.ts:34` declares
  // `JsonStorageType = 'jsonb' | 'json' | 'simple-json' | 'text'` and hands the resolved name straight to the
  // driver (`:74-88`, `:113-118`), in 141 entity files. These are those names, not a new capability. `jsonb`
  // and `json` stay apart because on PostgreSQL they are different physical columns, the way `datetime` and
  // `timestamp` are kept apart below; `defineEntityCatalog` refuses a reference between two different names for
  // the same reason it refuses a length mismatch.
  | { readonly type: 'jsonb' | 'json' | 'simple-json' }
  | { readonly type: 'boolean'; readonly default?: boolean }
  | { readonly type: 'datetime' | 'timestamp'; readonly default?: 'now' }
  | { readonly type: 'decimal'; readonly precision: number; readonly scale: number }
);

export type StorageScope =
  | { readonly level: 'global' }
  | { readonly level: 'tenant'; readonly tenant: string; readonly rungs?: readonly StorageRung[] }
  | {
      readonly level: 'organization';
      readonly tenant: string;
      readonly organization: string;
      readonly rungs?: readonly StorageRung[];
    };

/** The rungs a table's rows may sit at, weakest first: `global < tenant < organization`. */
export type StorageRung = 'global' | 'tenant' | 'organization';

export interface StorageIndex {
  readonly name: string;
  readonly columns: readonly string[];
  readonly unique: boolean;
}

export type ReferenceAction = 'NO ACTION' | 'RESTRICT' | 'CASCADE' | 'SET NULL';

export interface StorageReference {
  readonly name: string;
  readonly columns: readonly string[];
  readonly target: string;
  readonly targetColumns: readonly string[];
  readonly onDelete: ReferenceAction;
  readonly onUpdate: ReferenceAction;
}

export interface EntityMapping {
  readonly table: string;
  readonly scope: StorageScope;
  readonly columns: readonly StorageColumn[];
  readonly primary: readonly string[];
  readonly indexes: readonly StorageIndex[];
  readonly references: readonly StorageReference[];
}

function check(valid: boolean, what: string): asserts valid {
  if (!valid) throw new TypeError('Invalid mapping ' + what);
}

// Accept data records only. Unknown options such as an index predicate must never disappear silently.
function record(input: object, required: string[], optional: string[] = []): void {
  check(input !== null && typeof input === 'object', 'record');
  const prototype = Object.getPrototypeOf(input);
  check(prototype === Object.prototype || prototype === null, 'record');
  const keys = new Set([...required, ...optional]);
  check(required.every(key => Object.hasOwn(input, key)), 'missing field');
  for (const key of Reflect.ownKeys(input)) {
    const field = Object.getOwnPropertyDescriptor(input, key);
    check(typeof key === 'string' && keys.has(key) && field?.enumerable === true &&
      Object.hasOwn(field, 'value') && field.value !== undefined, 'unsupported field');
  }
}

function name(value: string, seen?: Set<string>): string {
  check(typeof value === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value) &&
    !Object.hasOwn(Object.prototype, value), 'identifier');
  const key = value.toLowerCase();
  check(!seen?.has(key), 'duplicate identifier');
  seen?.add(key);
  return value;
}

function list<T, U>(values: readonly T[], map: (value: T) => U, required = false): readonly U[] {
  check(Array.isArray(values) && (!required || values.length > 0), 'list');
  const result: U[] = [];
  for (let i = 0; i < values.length; i++) {
    const element = Object.getOwnPropertyDescriptor(values, i);
    check(element !== undefined && Object.hasOwn(element, 'value'), 'sparse list or accessor');
    result.push(map(element.value));
  }
  return Object.freeze(result);
}

function column(input: StorageColumn, names: Set<string>): StorageColumn {
  record(input, ['name', 'type', 'nullable'], ['default', 'length', 'precision', 'scale']);
  name(input.name, names);
  check(typeof input.nullable === 'boolean', 'nullability');
  const common = ['name', 'type', 'nullable'];
  switch (input.type) {
    case 'varchar':
      record(input, common, ['length']);
      check(input.length === undefined || (Number.isSafeInteger(input.length) && input.length > 0), 'length');
      break;
    case 'decimal':
      record(input, [...common, 'precision', 'scale']);
      check(Number.isSafeInteger(input.precision) && input.precision > 0 &&
        Number.isSafeInteger(input.scale) && input.scale >= 0 && input.scale <= input.precision, 'decimal');
      break;
    case 'boolean':
      record(input, common, ['default']);
      check(input.default === undefined || typeof input.default === 'boolean', 'boolean default');
      break;
    case 'datetime':
    case 'timestamp':
      record(input, common, ['default']);
      check(input.default === undefined || input.default === 'now', 'timestamp default');
      break;
    case 'text':
    case 'integer':
    case 'jsonb':
    case 'json':
    case 'simple-json':
      // No `default`: the kit spells a default as a boolean or 'now' only. A JSON default would be a value the
      // mapping cannot validate, and each dialect quotes and casts it differently.
      record(input, common);
      break;
    default: throw new TypeError('Unsupported storage type');
  }
  return Object.freeze({ ...input });
}

const RUNGS: readonly StorageRung[] = ['global', 'tenant', 'organization'];
const rungRank = (rung: StorageRung): number => RUNGS.indexOf(rung);

/** The rungs a declaration admits: contiguous, ending at the table's own level, never above it.
    Absent means the table's own level only, which is today's rule. */
function declaredRungs(scope: StorageScope): readonly StorageRung[] {
  if (scope.level === 'global') return RUNGS.slice(0, 1);
  const declared = scope.rungs ?? [scope.level];
  const seen = new Set<StorageRung>();
  for (const rung of declared) {
    check(RUNGS.includes(rung), 'unknown scope rung');
    check(!seen.has(rung), 'duplicate scope rung');
    seen.add(rung);
  }
  check(seen.has(scope.level), 'missing declared scope level');
  for (const rung of seen) check(rungRank(rung) <= rungRank(scope.level), 'scope rung above the table level');
  const ordered = RUNGS.filter(rung => seen.has(rung));
  check(ordered.length === rungRank(scope.level) - rungRank(ordered[0]!) + 1, 'scope rung gap');
  return Object.freeze(ordered);
}

/** The physical scope columns a declaration names, by rung. A `global` table names none. */
function scopeColumns(scope: StorageScope): { readonly tenant?: string; readonly organization?: string } {
  if (scope.level === 'global') return {};
  if (scope.level === 'tenant') return { tenant: scope.tenant };
  return { tenant: scope.tenant, organization: scope.organization };
}

/** The declared rungs and scope columns as one value, for the binding a driver is about to create. */
export function scopeSpec(scope: StorageScope): {
  readonly level: StorageRung;
  readonly rungs: readonly StorageRung[];
  readonly columns: { readonly tenant?: string; readonly organization?: string };
} {
  return Object.freeze({ level: scope.level, rungs: declaredRungs(scope), columns: Object.freeze(scopeColumns(scope)) });
}

/** Snapshot a host declaration without importing a driver, evaluating SQL or creating a table. */
export function defineEntityMapping(input: EntityMapping): EntityMapping {
  record(input, ['table', 'scope', 'columns', 'primary', 'indexes', 'references']);
  const table = name(input.table);
  const names = new Set<string>();
  const columns = list(input.columns, item => column(item, names), true);
  const fields = new Map(columns.map(c => [c.name, c]));
  const keys = (items: readonly string[], local = true): readonly string[] => {
    const seen = new Set<string>();
    return list(items, item => {
      const key = name(item, seen);
      check(!local || fields.has(key), 'unknown column');
      return key;
    }, true);
  };
  const primary = keys(input.primary);
  check(primary.every(key => !fields.get(key)!.nullable), 'nullable primary key');
  const scope = input.scope;
  record(scope, ['level'], ['tenant', 'organization', 'rungs']);
  const declared = declaredRungs(scope);
  const weakest = declared[0]!;
  // Derived from the declaration's own column names, never a hardcoded pair: a `tenant` table names one
  // column, an `organization` table two, a `global` table none.
  const scopeColumnNames = new Set(
    Object.values(scopeColumns(scope)).filter((key): key is string => key !== undefined),
  );
  switch (scope.level) {
    case 'global':
      record(scope, ['level']);
      break;
    case 'tenant':
    case 'organization': {
      const org = scope.level === 'organization';
      record(scope, org ? ['level', 'tenant', 'organization'] : ['level', 'tenant'], ['rungs']);
      const scoped = keys(org ? [scope.tenant, scope.organization] : [scope.tenant]);
      // A scope column may be null only for a rung the mapping declares below the rung it identifies:
      // the tenant column may be null only when a `global` rung exists, the organization column only when a
      // `tenant` (or `global`) rung exists. With no `rungs`, weakest === level and this is the current refusal.
      for (const key of scoped) {
        const identifies: StorageRung = org && key === scope.organization ? 'organization' : 'tenant';
        check(fields.get(key)!.nullable === (rungRank(weakest) < rungRank(identifies)), 'nullable scope');
      }
      break;
    }
    default: throw new TypeError('Invalid storage scope');
  }

  const constraints = new Set<string>();
  const indexes = list(input.indexes, index => {
    record(index, ['name', 'columns', 'unique']);
    name(index.name, constraints);
    check(typeof index.unique === 'boolean', 'index uniqueness');
    return Object.freeze({ ...index, columns: keys(index.columns) });
  });
  const actions: ReferenceAction[] = ['NO ACTION', 'RESTRICT', 'CASCADE', 'SET NULL'];
  const references = list(input.references, ref => {
    record(ref, ['name', 'columns', 'target', 'targetColumns', 'onDelete', 'onUpdate']);
    name(ref.name, constraints);
    name(ref.target);
    const local = keys(ref.columns);
    const remote = keys(ref.targetColumns, ref.target === table);
    check(local.length === remote.length, 'foreign key arity');
    for (const action of [ref.onDelete, ref.onUpdate]) {
      check(actions.includes(action), 'reference action');
      if (action === 'SET NULL') {
        check(local.every(key => fields.get(key)!.nullable), 'SET NULL');
        // A null in a scope column is a declared rung. A driver-side cascade must not choose one: before
        // hunk 1.3 this case was unreachable for a scope column (the old `nullable scope` rule kept them
        // non-null), so it refuses nothing the kit accepted before.
        check(local.every(key => !scopeColumnNames.has(key)), 'SET NULL on a scope column');
      }
    }
    return Object.freeze({ ...ref, columns: local, targetColumns: remote });
  });
  return Object.freeze({ table, scope: Object.freeze({ ...scope }), columns, primary, indexes, references });
}

function sameOrder(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

function compatible(left: StorageColumn, right: StorageColumn): boolean {
  if (left.type !== right.type) return false;
  if (left.type === 'varchar' && right.type === 'varchar') return left.length === right.length;
  if (left.type === 'decimal' && right.type === 'decimal') {
    return left.precision === right.precision && left.scale === right.scale;
  }
  return true;
}

/** Resolve physical references across the selected modules before any ORM creates metadata. */
export function defineEntityCatalog(inputs: readonly EntityMapping[]): readonly EntityMapping[] {
  const names = new Set<string>();
  const tables = list(inputs, input => {
    const table = defineEntityMapping(input);
    name(table.table, names);
    return table;
  });
  // SQLite and PostgreSQL share the index namespace across tables in a schema.
  for (const table of tables) for (const index of table.indexes) name(index.name, names);
  const targets = new Map(tables.map(table => [table.table, table]));
  for (const table of tables) {
    for (const ref of table.references) {
      const target = targets.get(ref.target);
      check(target !== undefined, 'missing reference target ' + ref.target);
      check(sameOrder(target.primary, ref.targetColumns) ||
        target.indexes.some(index => index.unique && sameOrder(index.columns, ref.targetColumns)),
        'non-unique reference target ' + ref.name);
      // A unique index over a nullable column does not constrain the rows where it is null, so it cannot be
      // a foreign-key target. Restricted to scope columns so no mapping the kit accepts today is refused.
      if (!sameOrder(target.primary, ref.targetColumns)) {
        const targetScope = new Set(
          Object.values(scopeColumns(target.scope)).filter((key): key is string => key !== undefined),
        );
        check(ref.targetColumns.every(key => !targetScope.has(key) ||
          !target.columns.find(column => column.name === key)!.nullable), 'nullable reference target ' + ref.name);
      }
      for (const [index, key] of ref.columns.entries()) {
        const local = table.columns.find(c => c.name === key)!;
        const remote = target.columns.find(c => c.name === ref.targetColumns[index])!;
        check(compatible(local, remote), 'incompatible reference fields ' + ref.name);
      }
    }
  }
  return tables;
}
