// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { createExecutionContext, type ExecutionContext } from '@ever-co/nestjs-context';

export type ScopeLevel = 'global' | 'tenant' | 'organization';
export type ScopeRung = ScopeLevel;
/** The ladder, weakest first. Exported because a host binding has to refuse a level that is not a rung. */
export const RUNGS: readonly ScopeRung[] = Object.freeze(['global', 'tenant', 'organization']);
export const rungRank = (rung: ScopeRung): number => RUNGS.indexOf(rung);

export interface TenantEntity { readonly tenantId: string }
export interface OrganizationEntity extends TenantEntity { readonly organizationId: string }
/** A row whose scope may be a declared absence. Only a rung-bound repository produces or reads these. */
export interface RungEntity { readonly tenantId: string | null }

export type FieldValue = string | number | boolean | null;
export type FieldMap = Readonly<Record<string, FieldValue>>;
export type Equality = Readonly<Record<string, Exclude<FieldValue, null>>>;
export type Branches = readonly Equality[];

/** The kit's own null test. Branded so a caller payload cannot construct it (index.ts:68-71 refuses objects). */
const absent = Symbol.for('@ever-co/nestjs-tenancy/scope-absent');
export interface ScopeAbsent { readonly [absent]: true }
export const SCOPE_ABSENT: ScopeAbsent = Object.freeze({ [absent]: true }) as ScopeAbsent;
export const isScopeAbsent = (value: unknown): value is ScopeAbsent =>
  typeof value === 'object' && value !== null && (value as ScopeAbsent)[absent] === true;
export type BranchValue = Exclude<FieldValue, null> | ScopeAbsent;
export type ScopedBranches = readonly Readonly<Record<string, BranchValue>>[];

/** Bind one trusted mapping per table. Every branch is a conjunction. Combine branches with OR.
    Unchanged, on purpose: widening this seam in the same PR is what breaks both driver packages
    (`packages/nestjs-typeorm/src/index.ts:108` and `packages/nestjs-mikro-orm/src/index.ts:141` feed their
    `where(branches: Branches)` straight from these methods), so the rung contract is a second interface and
    the adapters move onto it in their own PR. */
export interface PersistenceAdapter<Row extends TenantEntity> {
  readonly fields: readonly string[];
  find(branches: Branches): Promise<readonly Row[]>;
  insert(values: FieldMap): Promise<Row>;
  update(branches: Branches, values: FieldMap): Promise<number>;
  remove(branches: Branches): Promise<number>;
}

/** The same adapter for a rung table: a branch may carry the kit's declared absence, and a row may hold one. */
export interface ScopedPersistenceAdapter<Row extends RungEntity> {
  readonly fields: readonly string[];
  find(branches: ScopedBranches): Promise<readonly Row[]>;
  insert(values: FieldMap): Promise<Row>;
  update(branches: ScopedBranches, values: FieldMap): Promise<number>;
  remove(branches: ScopedBranches): Promise<number>;
}

export interface ScopedRepository<Row extends RungEntity> {
  find(context: ExecutionContext, branches: Branches): Promise<readonly Row[]>;
  insert(context: ExecutionContext, values: FieldMap): Promise<Row>;
  update(context: ExecutionContext, branches: Branches, values: FieldMap): Promise<number>;
  remove(context: ExecutionContext, branches: Branches): Promise<number>;
  /** The one operation that changes a row's rung, and only upward, under a named permission. */
  reassign(context: ExecutionContext, branches: Branches, to: ScopeRung, permission: string): Promise<number>;
}

export interface ScopeSpec {
  readonly level: ScopeLevel;
  readonly rungs: readonly ScopeRung[];
  readonly columns: { readonly tenant?: string; readonly organization?: string };
}

/** Writing an installation row (the `global` rung) is a named host operation, never a side effect of a binding. */
export const GLOBAL_WRITE_PERMISSION = 'scope:global:write';
export const REASSIGN_PERMISSION = 'scope:reassign:write';

/** Today's declaration, for a caller that passes no `spec`: the table's own level only, and its own columns.
    Exported so a host that records a binding can default to the same words instead of writing its own. */
export function defaultScopeSpec(level: ScopeLevel): ScopeSpec {
  const columns = level === 'organization' ? { tenant: 'tenantId', organization: 'organizationId' }
    : level === 'tenant' ? { tenant: 'tenantId' } : {};
  return Object.freeze({ level, rungs: Object.freeze([level] as readonly ScopeRung[]), columns });
}

function privileged(context: ExecutionContext, permission: string, what: string): void {
  const { actor, permissions } = createExecutionContext(context);
  if ((actor.kind !== 'service' && actor.kind !== 'system') || !permissions.includes(permission)) {
    throw new Error(what + ' requires a service or system actor with ' + permission);
  }
}

/** A binding's own conjunction. A rung below the binding's is stated absent; the binding's rung is stated equal. */
function resolveScope(level: ScopeLevel, context: ExecutionContext, spec: ScopeSpec): Readonly<Record<string, BranchValue>> {
  const { tenantId, organizationId } = createExecutionContext(context);
  if (level === 'global') {
    if (!spec.rungs.includes('global')) throw new TypeError('Table declares no global rung');
    const conjunction: Record<string, BranchValue> = {};
    if (spec.columns.tenant !== undefined) conjunction[spec.columns.tenant] = SCOPE_ABSENT;
    if (spec.columns.organization !== undefined) conjunction[spec.columns.organization] = SCOPE_ABSENT;
    return Object.freeze(conjunction);
  }
  if (level === 'tenant') return Object.freeze({ tenantId });
  if (!organizationId) throw new TypeError('Missing organization scope');   // unchanged: ADR-001's sentence
  return Object.freeze({ tenantId, organizationId });
}

/** The rung a stored row sits at. Monotone: a row never names an organization without a tenant. */
export function rungOfRow(row: RungEntity, spec: ScopeSpec): ScopeRung {
  // The column name comes from a declaration, so it is read through `Reflect.get`, never as an index:
  // `RungEntity` has no index signature and a declared name is not a property of the host's row type.
  const held = (column: string | undefined): boolean =>
    column !== undefined && Reflect.get(row, column) !== null && Reflect.get(row, column) !== undefined;
  const tenant = held(spec.columns.tenant);
  const organization = held(spec.columns.organization);
  if (organization && !tenant) throw new TypeError('Row names an organization with no tenant');
  if (organization) return 'organization';
  return tenant ? 'tenant' : 'global';
}

/** The values a write stamps on the scope columns: the binding's rung, never the caller's choice. An omitted
    column inherits a database default, so a rung below the binding is stamped as an explicit null. */
function stamp(level: ScopeLevel, context: ExecutionContext, spec: ScopeSpec): FieldMap {
  const { tenantId, organizationId } = createExecutionContext(context);
  const stamped: Record<string, FieldValue> = {};
  if (level === 'organization') {
    if (!organizationId) throw new TypeError('Missing organization scope');
    stamped[spec.columns.tenant!] = tenantId;
    stamped[spec.columns.organization!] = organizationId;
  } else if (level === 'tenant') {
    stamped[spec.columns.tenant!] = tenantId;
    if (spec.columns.organization !== undefined) stamped[spec.columns.organization] = null;
  } else {
    if (spec.columns.tenant !== undefined) stamped[spec.columns.tenant] = null;
    if (spec.columns.organization !== undefined) stamped[spec.columns.organization] = null;
  }
  return Object.freeze(stamped);
}

function fieldSet(fields: readonly string[]): Set<string> {
  if (!Array.isArray(fields) || !fields.length) throw new TypeError('Expected mapped fields');
  const reserved = new Set(['tenantid', 'organizationid', 'constructor', 'prototype', '__proto__']);
  const result = new Set<string>();
  for (const field of fields) {
    if (typeof field !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(field) || reserved.has(field.toLowerCase())) {
      throw new TypeError('Invalid or ambiguous mapped field');
    }
    reserved.add(field.toLowerCase());
    result.add(field);
  }
  return result;
}

function readFields(
  input: FieldMap, fields: Set<string>, scope: Readonly<Record<string, string>>, filter: boolean,
): Record<string, FieldValue> {
  if (input === null || typeof input !== 'object' ||
      (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)) {
    throw new TypeError('Expected a plain field map');
  }
  const result: Record<string, FieldValue> = {};
  for (const key of Reflect.ownKeys(input)) {
    const desc = Object.getOwnPropertyDescriptor(input, key);
    if (typeof key !== 'string' || !desc?.enumerable || !('value' in desc)) throw new TypeError('Expected data fields');
    const value: unknown = desc.value;
    if (key === 'tenantId' || key === 'organizationId') {
      if (!Object.hasOwn(scope, key) || value !== scope[key]) throw new TypeError('Conflicting scope');
      continue;
    }
    if (!fields.has(key)) throw new TypeError('Unmapped field');
    if (typeof value !== 'string' && typeof value !== 'boolean' &&
        !(typeof value === 'number' && Number.isFinite(value)) && !(value === null && !filter)) {
      throw new TypeError('Unsupported field value');
    }
    result[key] = value;
  }
  return result;
}

/** Use tenant bindings only for genuinely tenant-wide tables. Authorization remains a host check.
    `spec` is optional: a call that passes none gets today's declaration (`defaultScopeSpec`), so no existing
    call site changes. A rung binding always names the mapping's declaration and its adapter seam. */
export function createScopedRepository<Row extends OrganizationEntity>(
  level: 'organization', adapter: PersistenceAdapter<Row>, spec?: ScopeSpec,
): ScopedRepository<Row>;
export function createScopedRepository<Row extends TenantEntity>(
  level: 'tenant', adapter: PersistenceAdapter<Row>, spec?: ScopeSpec,
): ScopedRepository<Row>;
export function createScopedRepository<Row extends RungEntity>(
  level: 'global', adapter: ScopedPersistenceAdapter<Row>, spec: ScopeSpec,
): ScopedRepository<Row>;
export function createScopedRepository<Row extends RungEntity>(
  level: 'tenant' | 'organization', adapter: ScopedPersistenceAdapter<Row>, spec: ScopeSpec,
): ScopedRepository<Row>;
export function createScopedRepository<Row extends RungEntity>(
  level: ScopeLevel, adapter: ScopedPersistenceAdapter<Row>, spec: ScopeSpec = defaultScopeSpec(level),
): ScopedRepository<Row> {
  return bindScopedRepository(level, adapter, spec);
}

/** The entry a host uses when the level and the declaration arrive as values, which is how a recorded binding
    reads them. The `createScopedRepository` overloads are the consumer-facing door; this is the host's. */
export function bindScopedRepository<Row extends RungEntity>(
  level: ScopeLevel, adapter: ScopedPersistenceAdapter<Row>, spec: ScopeSpec,
): ScopedRepository<Row> {
  if (!RUNGS.includes(level)) throw new TypeError('Invalid scope level');
  if (!spec.rungs.includes(level)) throw new TypeError('Binding level is not a declared rung of the table');
  const fields = fieldSet(adapter.fields);
  // A declared scope column is stamped by the binding, never written by a caller, so it can never also be a
  // mapped field. `fieldSet` only knows today's two names; a rung declaration may name any column.
  for (const key of [spec.columns.tenant, spec.columns.organization]) {
    if (key !== undefined && fields.has(key)) throw new TypeError('A mapped field is a declared scope column');
  }
  if (level !== 'global' && spec.columns.tenant === undefined) throw new TypeError('A scoped binding needs a tenant column');
  if (level === 'organization' && spec.columns.organization === undefined) {
    throw new TypeError('An organization binding needs an organization column');
  }

  function bind(context: ExecutionContext) {
    const conjunction = resolveScope(level, context, spec);
    // readFields compares against the context's own values only, so a caller can state neither a scope that
    // is not its own nor the absence the binding is about to stamp.
    const stated: Record<string, string> = {};
    for (const [key, value] of Object.entries(conjunction)) if (typeof value === 'string') stated[key] = value;
    const scope = Object.freeze(stated);
    function filters(input: Branches, writing: boolean): ScopedBranches {
      if (!Array.isArray(input) || !input.length) throw new TypeError('Expected filter branches');
      const branches: Record<string, BranchValue>[] = [];
      const length = input.length;
      for (let i = 0; i < length; i++) {
        const property = Object.getOwnPropertyDescriptor(input, i);
        if (!property || !('value' in property)) throw new TypeError('Expected a dense branch list');
        const data = readFields(property.value, fields, scope, true);
        if (writing && !Object.keys(data).length) throw new TypeError('Refusing unqualified mutation');
        // readFields rejects null in equality predicates, even for drivers that ignore it by default.
        branches.push(Object.freeze({ ...data, ...conjunction }) as Record<string, BranchValue>);
      }
      return Object.freeze(branches);
    }
    function values(input: FieldMap): FieldMap {
      const data = readFields(input, fields, scope, false);
      if (!Object.keys(data).length) throw new TypeError('Missing write fields');
      return Object.freeze(data);
    }
    /** The invariant, in one line of code: never a row below my rung, and every row at my rung carries the
        context's own values. A null never matches an equality; a value never matches SCOPE_ABSENT. */
    function validate(row: Row): Row {
      const rung = rungOfRow(row, spec);
      const outside = level === 'global' ? rung !== 'global'
        : rungRank(rung) < rungRank(level) || row.tenantId !== scope.tenantId ||
          (level === 'organization' &&
            Reflect.get(row, spec.columns.organization!) !== scope.organizationId);
      if (outside) throw new Error('Adapter returned a row outside scope');
      return row;
    }
    return { conjunction, scope, filters, values, validate };
  }

  function writable(context: ExecutionContext): void {
    if (level === 'global') privileged(context, GLOBAL_WRITE_PERMISSION, 'Writing an installation row');
  }

  const repository: ScopedRepository<Row> = {
    async find(context, branches) {
      const { filters, validate } = bind(context);
      const rows = await adapter.find(filters(branches, false));
      if (!Array.isArray(rows)) throw new TypeError('Expected adapter rows');
      return Object.freeze(Array.from(rows, validate));
    },
    async insert(context, input) {
      writable(context);
      const { values, validate } = bind(context);
      return validate(await adapter.insert(Object.freeze({ ...values(input), ...stamp(level, context, spec) })));
    },
    async update(context, branches, input) {
      writable(context);
      const { filters, values } = bind(context);
      // `values` only ever yields mapped fields, and a declared scope column is never one (above), so a
      // normal write cannot change a row's rung. `reassign` is the only scope write.
      return adapter.update(filters(branches, true), values(input));
    },
    async remove(context, branches) {
      writable(context);
      return adapter.remove(bind(context).filters(branches, true));
    },
    // The one operation that changes a row's rung, and only upward, and only for a service or system actor
    // holding the permission the host names. A rung below the binding's is never reachable.
    async reassign(context, branches, to, permission) {
      privileged(context, permission, 'Moving a row to another scope level');
      if (permission !== REASSIGN_PERMISSION) throw new TypeError('Reassign needs ' + REASSIGN_PERMISSION);
      if (!spec.rungs.includes(to) || rungRank(to) <= rungRank(level)) {
        throw new TypeError('Reassign must move a row up a declared rung');
      }
      const { filters } = bind(context);
      return adapter.update(filters(branches, true), stamp(to, context, spec));
    },
  };
  return Object.freeze(repository);
}
