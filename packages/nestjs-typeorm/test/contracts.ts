// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import type { EntityManager, EntitySchema } from 'typeorm';
import type { OrmHost, RepositoryBinding } from '@ever-co/nestjs-orm';
import { bindTypeOrmRepository } from '../src/index';

interface Row { tenantId: string; organizationId: string; code: string; quantity: number }
declare const host: OrmHost<EntityManager>;
declare const entity: EntitySchema<Row>;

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
