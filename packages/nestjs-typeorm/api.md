# API report

## dist/index.d.cts

```ts
import { EntityManager, EntityTarget } from "typeorm";
import { OrmHost, RepositoryBinding } from "@ever-co/nestjs-orm";
import { OrganizationEntity, RungEntity, ScopeSpec, TenantEntity } from "@ever-co/nestjs-tenancy";
export interface TypeOrmMapping<Row extends RungEntity> {
  readonly entity: EntityTarget<Row>;
  /** Scalar property names. Include every local key. Scope is supplied by the host. */
  readonly fields: readonly Exclude<Extract<keyof Row, string>, 'tenantId' | 'organizationId'>[];
  /** The rung declaration the table's mapping made, from `scopeSpec(defineEntityMapping(...).scope)`.
        Absent means the table's own level only, which is every binding the kit issues today. */
  readonly spec?: ScopeSpec;
}
/** Resolve the selected manager only inside the host transaction. */
export declare function bindTypeOrmRepository<Row extends OrganizationEntity>(host: OrmHost<EntityManager>, level: 'organization', mapping: TypeOrmMapping<Row>): RepositoryBinding<Row>;
export declare function bindTypeOrmRepository<Row extends TenantEntity>(host: OrmHost<EntityManager>, level: 'tenant', mapping: TypeOrmMapping<Row>): RepositoryBinding<Row>;
export declare function bindTypeOrmRepository<Row extends RungEntity>(host: OrmHost<EntityManager>, level: 'global', mapping: TypeOrmMapping<Row> & {
  readonly spec: ScopeSpec;
}): RepositoryBinding<Row>;
```

## dist/index.d.ts

```ts
import { EntityManager, EntityTarget } from "typeorm";
import { OrmHost, RepositoryBinding } from "@ever-co/nestjs-orm";
import { OrganizationEntity, RungEntity, ScopeSpec, TenantEntity } from "@ever-co/nestjs-tenancy";
export interface TypeOrmMapping<Row extends RungEntity> {
  readonly entity: EntityTarget<Row>;
  /** Scalar property names. Include every local key. Scope is supplied by the host. */
  readonly fields: readonly Exclude<Extract<keyof Row, string>, 'tenantId' | 'organizationId'>[];
  /** The rung declaration the table's mapping made, from `scopeSpec(defineEntityMapping(...).scope)`.
        Absent means the table's own level only, which is every binding the kit issues today. */
  readonly spec?: ScopeSpec;
}
/** Resolve the selected manager only inside the host transaction. */
export declare function bindTypeOrmRepository<Row extends OrganizationEntity>(host: OrmHost<EntityManager>, level: 'organization', mapping: TypeOrmMapping<Row>): RepositoryBinding<Row>;
export declare function bindTypeOrmRepository<Row extends TenantEntity>(host: OrmHost<EntityManager>, level: 'tenant', mapping: TypeOrmMapping<Row>): RepositoryBinding<Row>;
export declare function bindTypeOrmRepository<Row extends RungEntity>(host: OrmHost<EntityManager>, level: 'global', mapping: TypeOrmMapping<Row> & {
  readonly spec: ScopeSpec;
}): RepositoryBinding<Row>;
```
