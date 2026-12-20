// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import {
  typeOrmDriver, mikroOrmDriver, createOrmHost, defineEntityMapping, defineEntityCatalog, indexDdl,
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
const delivery = defineEntityMapping({
  table: 'delivery', scope: { level: 'global' },
  columns: [
    { name: 'id', type: 'varchar', nullable: false },
    { name: 'status', type: 'varchar', nullable: false },
    { name: 'deletedAt', type: 'datetime', nullable: true },
  ],
  primary: ['id'],
  indexes: [{
    name: 'uq_delivery_live', columns: ['status'], unique: true,
    where: [{ column: 'status', op: 'not-in', values: ['CANCELED'] }, { column: 'deletedAt', op: 'is-null' }],
  }],
  references: [],
});
const live = delivery.indexes[0]!;
indexDdl(delivery, live, 'sqlite');
// @ts-expect-error an index predicate is a conjunction of tests, never SQL text
defineEntityMapping({ ...delivery, indexes: [{ ...live, where: 'deletedAt IS NULL' }] });
// @ts-expect-error OR is not in the predicate vocabulary
defineEntityMapping({ ...delivery, indexes: [{ ...live, where: [{ column: 'status', op: 'or' }] }] });
// @ts-expect-error a null test carries no value
defineEntityMapping({ ...delivery, indexes: [{ ...live, where: [{ column: 'deletedAt', op: 'is-null', value: 1 }] }] });
// @ts-expect-error an index is rendered for a dialect the kit names, not one it guesses
indexDdl(delivery, live, 'oracle');
// @ts-expect-error a registered index and its covering predicate are read-only
delivery.indexes[0]!.where!.push({ column: 'deletedAt', op: 'is-null' });
// @ts-expect-error decimal columns must specify their scale
defineEntityMapping({ ...price, columns: [{ name: 'x', type: 'decimal', nullable: false, precision: 10 }] });
// @ts-expect-error organization scope always names both fields
defineEntityMapping({ ...price, scope: { level: 'organization', tenant: 'tenantId' } });
