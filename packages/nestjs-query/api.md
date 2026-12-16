# API report

## dist/index.d.cts

```ts
import { ExecutionContext } from "@ever-co/nestjs-context";
import { ApiQueryParams, ApiQuerySchema, DynamicQueryFieldRef, SortKey } from "@ever-co/query";
export interface ListResource {
  readonly level: 'tenant' | 'organization';
  readonly schema: ApiQuerySchema;
  /** Trusted scalar entity properties. Omit scope columns, relations and sensitive data. */
  readonly columns: readonly string[];
  /** A non-null leading column followed by id can resume a two-value cursor. */
  readonly cursorColumns?: readonly string[];
  /** Resolve field references inside this request. Return a mapped scalar property. */
  readonly resolveColumn?: (field: DynamicQueryFieldRef) => string | undefined;
}
type Row = Record<string, unknown>;
type ScopedRow = {
  readonly tenantId: string;
  readonly organizationId?: string | null;
};
type Direction = SortKey['direction'];
type Order = Record<string, Direction>;
/** Supply the installed driver's operator functions. No ORM is loaded at module import time. */
export interface TypeOrmOperators<Op> {
  Equal(value: unknown): Op;
  Not(value: Op): Op;
  In(values: readonly unknown[]): Op;
  Between(low: unknown, high: unknown): Op;
  IsNull(): Op;
  Like(pattern: string): Op;
  MoreThan(value: unknown): Op;
  LessThan(value: unknown): Op;
  MoreThanOrEqual(value: unknown): Op;
  LessThanOrEqual(value: unknown): Op;
  And(...values: Op[]): Op;
}
export interface ListPlan {
  readonly typeOrm: <Op>(driver: TypeOrmOperators<Op>) => {
    where: Row[];
    order: Order;
    select: Record<string, true>;
    skip: number;
    take: number;
  };
  readonly mikroOrm: () => {
    where: Row;
    options: {
      orderBy: Order;
      fields: string[];
      offset: number;
      limit: number;
    };
  };
  /** Check returned scope, restore display order and expose only selected public properties. */
  readonly finish: (rows: readonly ScopedRow[]) => readonly Row[];
}
/** Compile a request against an authenticated context and a trusted table mapping. */
export declare function planList(context: ExecutionContext, resource: ListResource, params: ApiQueryParams): ListPlan;
export {};
```

## dist/index.d.ts

```ts
import { ExecutionContext } from "@ever-co/nestjs-context";
import { ApiQueryParams, ApiQuerySchema, DynamicQueryFieldRef, SortKey } from "@ever-co/query";
export interface ListResource {
  readonly level: 'tenant' | 'organization';
  readonly schema: ApiQuerySchema;
  /** Trusted scalar entity properties. Omit scope columns, relations and sensitive data. */
  readonly columns: readonly string[];
  /** A non-null leading column followed by id can resume a two-value cursor. */
  readonly cursorColumns?: readonly string[];
  /** Resolve field references inside this request. Return a mapped scalar property. */
  readonly resolveColumn?: (field: DynamicQueryFieldRef) => string | undefined;
}
type Row = Record<string, unknown>;
type ScopedRow = {
  readonly tenantId: string;
  readonly organizationId?: string | null;
};
type Direction = SortKey['direction'];
type Order = Record<string, Direction>;
/** Supply the installed driver's operator functions. No ORM is loaded at module import time. */
export interface TypeOrmOperators<Op> {
  Equal(value: unknown): Op;
  Not(value: Op): Op;
  In(values: readonly unknown[]): Op;
  Between(low: unknown, high: unknown): Op;
  IsNull(): Op;
  Like(pattern: string): Op;
  MoreThan(value: unknown): Op;
  LessThan(value: unknown): Op;
  MoreThanOrEqual(value: unknown): Op;
  LessThanOrEqual(value: unknown): Op;
  And(...values: Op[]): Op;
}
export interface ListPlan {
  readonly typeOrm: <Op>(driver: TypeOrmOperators<Op>) => {
    where: Row[];
    order: Order;
    select: Record<string, true>;
    skip: number;
    take: number;
  };
  readonly mikroOrm: () => {
    where: Row;
    options: {
      orderBy: Order;
      fields: string[];
      offset: number;
      limit: number;
    };
  };
  /** Check returned scope, restore display order and expose only selected public properties. */
  readonly finish: (rows: readonly ScopedRow[]) => readonly Row[];
}
/** Compile a request against an authenticated context and a trusted table mapping. */
export declare function planList(context: ExecutionContext, resource: ListResource, params: ApiQueryParams): ListPlan;
export {};
```
