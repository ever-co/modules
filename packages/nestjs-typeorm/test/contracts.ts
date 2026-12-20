// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import type { EntityManager, EntitySchema } from 'typeorm';
import type { OrmHost, RepositoryBinding } from '@ever-co/nestjs-orm';
import type { ScopeSpec } from '@ever-co/nestjs-tenancy';
import { bindTypeOrmRepository } from '../src/index';

interface Row { tenantId: string; organizationId: string; code: string; quantity: number }
interface RungRow { tenantId: string | null; organizationId: string | null; code: string; quantity: number }
declare const host: OrmHost<EntityManager>;
declare const entity: EntitySchema<Row>;
declare const rungEntity: EntitySchema<RungRow>;
declare const rungSpec: ScopeSpec;

const binding: RepositoryBinding<Row> = bindTypeOrmRepository(host, 'organization', {
  entity, fields: ['code', 'quantity'],
});
void binding;
// @ts-expect-error Scope properties cannot be assigned by callers.
bindTypeOrmRepository(host, 'organization', {
  entity,
  fields: ['organizationId'],
});
// @ts-expect-error Fields refer to real mapped property names.
bindTypeOrmRepository<Row>(host, 'organization', {
  entity,
  fields: ['missing'],
});

// A rung binding names the declaration the table's mapping made; every call above keeps its two arguments.
const rung: RepositoryBinding<RungRow> = bindTypeOrmRepository(host, 'global', {
  entity: rungEntity, fields: ['code', 'quantity'], spec: rungSpec,
});
void rung;
// @ts-expect-error the global rung has no default declaration
bindTypeOrmRepository(host, 'global', { entity: rungEntity, fields: ['code', 'quantity'] });
