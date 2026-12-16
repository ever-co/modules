// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { typeOrmDriver, mikroOrmDriver, createOrmHost } from '../src/index';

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
