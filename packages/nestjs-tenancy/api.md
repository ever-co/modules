# API report

## dist/index.d.cts

```ts
import { ExecutionContext } from "@ever-co/nestjs-context";
export type ScopeLevel = 'global' | 'tenant' | 'organization';
export type ScopeRung = ScopeLevel;
/** The ladder, weakest first. Exported because a host binding has to refuse a level that is not a rung. */
export declare const RUNGS: readonly ScopeRung[];
export declare const rungRank: (rung: ScopeRung) => number;
export interface TenantEntity {
  readonly tenantId: string;
}
export interface OrganizationEntity extends TenantEntity {
  readonly organizationId: string;
}
/** A row whose scope may be a declared absence. Only a rung-bound repository produces or reads these. */
export interface RungEntity {
  readonly tenantId: string | null;
}
export type FieldValue = string | number | boolean | null;
export type FieldMap = Readonly<Record<string, FieldValue>>;
export type Equality = Readonly<Record<string, Exclude<FieldValue, null>>>;
export type Branches = readonly Equality[];
/** The kit's own null test. Branded so a caller payload cannot construct it (index.ts:68-71 refuses objects). */
declare const absent: unique symbol;
export interface ScopeAbsent {
  readonly [absent]: true;
}
export declare const SCOPE_ABSENT: ScopeAbsent;
export declare const isScopeAbsent: (value: unknown) => value is ScopeAbsent;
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
  readonly columns: {
    readonly tenant?: string;
    readonly organization?: string;
  };
}
/** Writing an installation row (the `global` rung) is a named host operation, never a side effect of a binding. */
export declare const GLOBAL_WRITE_PERMISSION = "scope:global:write";
export declare const REASSIGN_PERMISSION = "scope:reassign:write";
/** Today's declaration, for a caller that passes no `spec`: the table's own level only, and its own columns.
    Exported so a host that records a binding can default to the same words instead of writing its own. */
export declare function defaultScopeSpec(level: ScopeLevel): ScopeSpec;
/** The rung a stored row sits at. Monotone: a row never names an organization without a tenant. */
export declare function rungOfRow(row: RungEntity, spec: ScopeSpec): ScopeRung;
/** Use tenant bindings only for genuinely tenant-wide tables. Authorization remains a host check.
    `spec` is optional: a call that passes none gets today's declaration (`defaultScopeSpec`), so no existing
    call site changes. A rung binding always names the mapping's declaration and its adapter seam. */
export declare function createScopedRepository<Row extends OrganizationEntity>(level: 'organization', adapter: PersistenceAdapter<Row>, spec?: ScopeSpec): ScopedRepository<Row>;
export declare function createScopedRepository<Row extends TenantEntity>(level: 'tenant', adapter: PersistenceAdapter<Row>, spec?: ScopeSpec): ScopedRepository<Row>;
export declare function createScopedRepository<Row extends RungEntity>(level: 'global', adapter: ScopedPersistenceAdapter<Row>, spec: ScopeSpec): ScopedRepository<Row>;
export declare function createScopedRepository<Row extends RungEntity>(level: 'tenant' | 'organization', adapter: ScopedPersistenceAdapter<Row>, spec: ScopeSpec): ScopedRepository<Row>;
/** The entry a host uses when the level and the declaration arrive as values, which is how a recorded binding
    reads them. The `createScopedRepository` overloads are the consumer-facing door; this is the host's. */
export declare function bindScopedRepository<Row extends RungEntity>(level: ScopeLevel, adapter: ScopedPersistenceAdapter<Row>, spec: ScopeSpec): ScopedRepository<Row>;
export {};
```

## dist/index.d.ts

```ts
import { ExecutionContext } from "@ever-co/nestjs-context";
export type ScopeLevel = 'global' | 'tenant' | 'organization';
export type ScopeRung = ScopeLevel;
/** The ladder, weakest first. Exported because a host binding has to refuse a level that is not a rung. */
export declare const RUNGS: readonly ScopeRung[];
export declare const rungRank: (rung: ScopeRung) => number;
export interface TenantEntity {
  readonly tenantId: string;
}
export interface OrganizationEntity extends TenantEntity {
  readonly organizationId: string;
}
/** A row whose scope may be a declared absence. Only a rung-bound repository produces or reads these. */
export interface RungEntity {
  readonly tenantId: string | null;
}
export type FieldValue = string | number | boolean | null;
export type FieldMap = Readonly<Record<string, FieldValue>>;
export type Equality = Readonly<Record<string, Exclude<FieldValue, null>>>;
export type Branches = readonly Equality[];
/** The kit's own null test. Branded so a caller payload cannot construct it (index.ts:68-71 refuses objects). */
declare const absent: unique symbol;
export interface ScopeAbsent {
  readonly [absent]: true;
}
export declare const SCOPE_ABSENT: ScopeAbsent;
export declare const isScopeAbsent: (value: unknown) => value is ScopeAbsent;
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
  readonly columns: {
    readonly tenant?: string;
    readonly organization?: string;
  };
}
/** Writing an installation row (the `global` rung) is a named host operation, never a side effect of a binding. */
export declare const GLOBAL_WRITE_PERMISSION = "scope:global:write";
export declare const REASSIGN_PERMISSION = "scope:reassign:write";
/** Today's declaration, for a caller that passes no `spec`: the table's own level only, and its own columns.
    Exported so a host that records a binding can default to the same words instead of writing its own. */
export declare function defaultScopeSpec(level: ScopeLevel): ScopeSpec;
/** The rung a stored row sits at. Monotone: a row never names an organization without a tenant. */
export declare function rungOfRow(row: RungEntity, spec: ScopeSpec): ScopeRung;
/** Use tenant bindings only for genuinely tenant-wide tables. Authorization remains a host check.
    `spec` is optional: a call that passes none gets today's declaration (`defaultScopeSpec`), so no existing
    call site changes. A rung binding always names the mapping's declaration and its adapter seam. */
export declare function createScopedRepository<Row extends OrganizationEntity>(level: 'organization', adapter: PersistenceAdapter<Row>, spec?: ScopeSpec): ScopedRepository<Row>;
export declare function createScopedRepository<Row extends TenantEntity>(level: 'tenant', adapter: PersistenceAdapter<Row>, spec?: ScopeSpec): ScopedRepository<Row>;
export declare function createScopedRepository<Row extends RungEntity>(level: 'global', adapter: ScopedPersistenceAdapter<Row>, spec: ScopeSpec): ScopedRepository<Row>;
export declare function createScopedRepository<Row extends RungEntity>(level: 'tenant' | 'organization', adapter: ScopedPersistenceAdapter<Row>, spec: ScopeSpec): ScopedRepository<Row>;
/** The entry a host uses when the level and the declaration arrive as values, which is how a recorded binding
    reads them. The `createScopedRepository` overloads are the consumer-facing door; this is the host's. */
export declare function bindScopedRepository<Row extends RungEntity>(level: ScopeLevel, adapter: ScopedPersistenceAdapter<Row>, spec: ScopeSpec): ScopedRepository<Row>;
export {};
```
