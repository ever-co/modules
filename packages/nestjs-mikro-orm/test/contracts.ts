// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import type { OrmHost, RepositoryBinding } from '@ever-co/nestjs-orm';
import { bindMikroOrmRepository } from '../src/index';

interface Row { tenantId: string; organizationId: string; code: string; quantity: number }
declare const host: OrmHost<{ isInTransaction(): boolean }>;
declare const entity: { readonly class: new () => Row };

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
