# API report

## dist/index.d.cts

```ts
import { ExecutionContext } from "@ever-co/nestjs-context";
export type ScopeLevel = 'tenant' | 'organization';
export interface TenantEntity {
  readonly tenantId: string;
}
export interface OrganizationEntity extends TenantEntity {
  readonly organizationId: string;
}
export type FieldValue = string | number | boolean | null;
export type FieldMap = Readonly<Record<string, FieldValue>>;
export type Equality = Readonly<Record<string, Exclude<FieldValue, null>>>;
export type Branches = readonly Equality[];
/** Bind one trusted mapping per table. Every branch is a conjunction. Combine branches with OR. */
export interface PersistenceAdapter<Row extends TenantEntity> {
  readonly fields: readonly string[];
  find(branches: Branches): Promise<readonly Row[]>;
  insert(values: FieldMap): Promise<Row>;
  update(branches: Branches, values: FieldMap): Promise<number>;
  remove(branches: Branches): Promise<number>;
}
export interface ScopedRepository<Row extends TenantEntity> {
  find(context: ExecutionContext, branches: Branches): Promise<readonly Row[]>;
  insert(context: ExecutionContext, values: FieldMap): Promise<Row>;
  update(context: ExecutionContext, branches: Branches, values: FieldMap): Promise<number>;
  remove(context: ExecutionContext, branches: Branches): Promise<number>;
}
/** Use tenant bindings only for genuinely tenant-wide tables. Authorization remains a host check. */
export declare function createScopedRepository<Row extends OrganizationEntity>(level: 'organization', adapter: PersistenceAdapter<Row>): ScopedRepository<Row>;
export declare function createScopedRepository<Row extends TenantEntity>(level: 'tenant', adapter: PersistenceAdapter<Row>): ScopedRepository<Row>;
```

## dist/index.d.ts

```ts
import { ExecutionContext } from "@ever-co/nestjs-context";
export type ScopeLevel = 'tenant' | 'organization';
export interface TenantEntity {
  readonly tenantId: string;
}
export interface OrganizationEntity extends TenantEntity {
  readonly organizationId: string;
}
export type FieldValue = string | number | boolean | null;
export type FieldMap = Readonly<Record<string, FieldValue>>;
export type Equality = Readonly<Record<string, Exclude<FieldValue, null>>>;
export type Branches = readonly Equality[];
/** Bind one trusted mapping per table. Every branch is a conjunction. Combine branches with OR. */
export interface PersistenceAdapter<Row extends TenantEntity> {
  readonly fields: readonly string[];
  find(branches: Branches): Promise<readonly Row[]>;
  insert(values: FieldMap): Promise<Row>;
  update(branches: Branches, values: FieldMap): Promise<number>;
  remove(branches: Branches): Promise<number>;
}
export interface ScopedRepository<Row extends TenantEntity> {
  find(context: ExecutionContext, branches: Branches): Promise<readonly Row[]>;
  insert(context: ExecutionContext, values: FieldMap): Promise<Row>;
  update(context: ExecutionContext, branches: Branches, values: FieldMap): Promise<number>;
  remove(context: ExecutionContext, branches: Branches): Promise<number>;
}
/** Use tenant bindings only for genuinely tenant-wide tables. Authorization remains a host check. */
export declare function createScopedRepository<Row extends OrganizationEntity>(level: 'organization', adapter: PersistenceAdapter<Row>): ScopedRepository<Row>;
export declare function createScopedRepository<Row extends TenantEntity>(level: 'tenant', adapter: PersistenceAdapter<Row>): ScopedRepository<Row>;
```
