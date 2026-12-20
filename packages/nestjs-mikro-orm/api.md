# API report

## dist/index.d.cts

```ts
import { OrmHost, RepositoryBinding } from "@ever-co/nestjs-orm";
import { OrganizationEntity, RungEntity, ScopeSpec, TenantEntity } from "@ever-co/nestjs-tenancy";
type Constructor<Row> = abstract new (...args: never[]) => Row;
type Target<Row> = Constructor<Row> | {
  readonly class: Constructor<Row>;
} | {
  readonly meta: {
    readonly class: {
      readonly prototype: Row;
    };
  };
};
export interface MikroOrmMapping<Row extends RungEntity> {
  readonly entity: Target<Row>;
  readonly fields: readonly Exclude<Extract<keyof Row, string>, 'tenantId' | 'organizationId'>[];
  /** The rung declaration the table's mapping made, from `scopeSpec(defineEntityMapping(...).scope)`.
        Absent means the table's own level only, which is every binding the kit issues today. */
  readonly spec?: ScopeSpec;
}
export declare function bindMikroOrmRepository<Row extends OrganizationEntity, Manager>(host: OrmHost<Manager>, level: 'organization', mapping: MikroOrmMapping<Row>): RepositoryBinding<Row>;
export declare function bindMikroOrmRepository<Row extends TenantEntity, Manager>(host: OrmHost<Manager>, level: 'tenant', mapping: MikroOrmMapping<Row>): RepositoryBinding<Row>;
export declare function bindMikroOrmRepository<Row extends RungEntity, Manager>(host: OrmHost<Manager>, level: 'global', mapping: MikroOrmMapping<Row> & {
  readonly spec: ScopeSpec;
}): RepositoryBinding<Row>;
export {};
```

## dist/index.d.ts

```ts
import { OrmHost, RepositoryBinding } from "@ever-co/nestjs-orm";
import { OrganizationEntity, RungEntity, ScopeSpec, TenantEntity } from "@ever-co/nestjs-tenancy";
type Constructor<Row> = abstract new (...args: never[]) => Row;
type Target<Row> = Constructor<Row> | {
  readonly class: Constructor<Row>;
} | {
  readonly meta: {
    readonly class: {
      readonly prototype: Row;
    };
  };
};
export interface MikroOrmMapping<Row extends RungEntity> {
  readonly entity: Target<Row>;
  readonly fields: readonly Exclude<Extract<keyof Row, string>, 'tenantId' | 'organizationId'>[];
  /** The rung declaration the table's mapping made, from `scopeSpec(defineEntityMapping(...).scope)`.
        Absent means the table's own level only, which is every binding the kit issues today. */
  readonly spec?: ScopeSpec;
}
export declare function bindMikroOrmRepository<Row extends OrganizationEntity, Manager>(host: OrmHost<Manager>, level: 'organization', mapping: MikroOrmMapping<Row>): RepositoryBinding<Row>;
export declare function bindMikroOrmRepository<Row extends TenantEntity, Manager>(host: OrmHost<Manager>, level: 'tenant', mapping: MikroOrmMapping<Row>): RepositoryBinding<Row>;
export declare function bindMikroOrmRepository<Row extends RungEntity, Manager>(host: OrmHost<Manager>, level: 'global', mapping: MikroOrmMapping<Row> & {
  readonly spec: ScopeSpec;
}): RepositoryBinding<Row>;
export {};
```
