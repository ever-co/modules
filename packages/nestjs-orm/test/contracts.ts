// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import {
  typeOrmDriver, mikroOrmDriver, createOrmHost, defineEntityCatalog, defineEntityMapping, scopeSpec,
} from '../src/index';

interface Manager { saveRow(id: string): Promise<void> }
type Job<T> = (manager: Manager) => Promise<T>;

declare const source: {
  readonly manager: Manager;
  readonly options: { type: 'postgres' };
  transaction<T>(job: Job<T>): Promise<T>;
  transaction<T>(isolation: string, job: Job<T>): Promise<T>;
};
declare const mikro: {
  em: {
    getConnection(): object;
    fork(): { transactional<T>(job: Job<T>): Promise<T> };
  };
};

// The manager must survive overload inference. This file is type-checked only.
const driver = typeOrmDriver(source);
driver.transaction(manager => manager.saveRow('id'));
mikroOrmDriver(mikro, 'postgres').transaction(manager => manager.saveRow('id'));
const host = createOrmHost({
  driver,
  outbox: { enqueue: (manager, event) => manager.saveRow(event.eventId) },
});
host.bind('organization', manager => ({
  fields: ['id'],
  find: async () => [],
  insert: async () => {
    await manager.saveRow('id');
    return { tenantId: 't', organizationId: 'o', id: 'id' };
  },
  update: async () => 1,
  remove: async () => 1,
}));

const price = defineEntityMapping({
  table: 'price', scope: { level: 'tenant', tenant: 'tenantId' },
  columns: [
    { name: 'tenantId', type: 'varchar', nullable: false },
    { name: 'id', type: 'varchar', nullable: false },
    { name: 'amount', type: 'decimal', precision: 26, scale: 12, nullable: false },
  ],
  primary: ['tenantId', 'id'], indexes: [], references: [],
});
defineEntityCatalog([price]);
// @ts-expect-error a registered key order is read-only
price.primary.reverse();
// @ts-expect-error decimal columns must specify their scale
defineEntityMapping({ ...price, columns: [{ name: 'x', type: 'decimal', nullable: false, precision: 10 }] });
// @ts-expect-error organization scope always names both fields
defineEntityMapping({ ...price, scope: { level: 'organization', tenant: 'tenantId' } });

// The rung declaration a mapping makes reaches the host as one value.
const install = defineEntityMapping({
  table: 'install', scope: { level: 'tenant', tenant: 'tenantId', rungs: ['global', 'tenant'] },
  columns: [
    { name: 'tenantId', type: 'varchar', nullable: true },
    { name: 'id', type: 'varchar', nullable: false },
    { name: 'body', type: 'jsonb', nullable: true },
  ],
  primary: ['id'], indexes: [], references: [],
});
const rungSpec = scopeSpec(install.scope);
host.bind('global', manager => ({
  fields: ['id'],
  find: async () => [],
  insert: async () => {
    await manager.saveRow('id');
    return { tenantId: null, id: 'id' };
  },
  update: async () => 1,
  remove: async () => 1,
}), rungSpec);
// @ts-expect-error a global binding names the declaration its mapping made
host.bind('global', manager => ({
  fields: ['id'],
  find: async () => [],
  insert: async () => ({ tenantId: null, id: 'id' }),
  update: async () => 1,
  remove: async () => 1,
}));
// @ts-expect-error a rung is a level of the ladder, not a free string
defineEntityMapping({ ...install, scope: { level: 'tenant', tenant: 'tenantId', rungs: ['planet'] } });
