// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import type { OrmHost, RepositoryBinding } from '@ever-co/nestjs-orm';
import type { ScopeSpec } from '@ever-co/nestjs-tenancy';
import { bindMikroOrmRepository } from '../src/index';

interface Row { tenantId: string; organizationId: string; code: string; quantity: number }
interface RungRow { tenantId: string | null; organizationId: string | null; code: string; quantity: number }
declare const host: OrmHost<{ isInTransaction(): boolean }>;
declare const entity: { readonly class: new () => Row };
declare const rungEntity: { readonly class: new () => RungRow };
declare const rungSpec: ScopeSpec;

const binding: RepositoryBinding<Row> = bindMikroOrmRepository(host, 'organization', {
  entity, fields: ['code', 'quantity'],
});
void binding;
// @ts-expect-error Scope properties cannot be assigned by callers.
bindMikroOrmRepository(host, 'organization', {
  entity,
  fields: ['organizationId'],
});
// @ts-expect-error Fields refer to real mapped property names.
bindMikroOrmRepository<Row, { isInTransaction(): boolean }>(host, 'organization', {
  entity,
  fields: ['missing'],
});

declare const legacySchema: { readonly meta: { readonly class: { readonly prototype: Row } } };
const legacy: RepositoryBinding<Row> = bindMikroOrmRepository(host, 'organization', {
  entity: legacySchema, fields: ['code', 'quantity'],
});
void legacy;

// A rung binding names the declaration the table's mapping made; every call above keeps its two arguments.
const rung: RepositoryBinding<RungRow> = bindMikroOrmRepository(host, 'global', {
  entity: rungEntity, fields: ['code', 'quantity'], spec: rungSpec,
});
void rung;
// @ts-expect-error the global rung has no default declaration
bindMikroOrmRepository(host, 'global', { entity: rungEntity, fields: ['code', 'quantity'] });
