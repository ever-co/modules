// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { CatalogService, catalogManifest } = require('../dist/index.cjs');

const context = { tenantId: 'company', organizationId: 'west', actor: { id: 'alice', kind: 'user' },
  permissions: [], correlationId: 'request-1', locale: 'en' };
const scope = { tenantId: 'company', organizationId: 'west' };
const product = { productId: 'item' };
const variant = { ...product, variantId: 'size' };
const change = { channelId: 'web', status: 'ACTIVE' };
const publication = { ...change, publishedAt: 0, unpublishedAt: null };
const plan = { upserts: [publication], removed: [] };
const command = { subject: product, expectedRevision: 'v1', changes: [change] };

function fixture() {
  const snapshot = { ...scope, productId: 'item', enabled: true, lifecycleActive: true, revision: 'v1',
    product: [], variant: null };
  const enqueue = jest.fn(async () => {});
  const transaction = jest.fn(async (ctx, work) => work({ context: ctx, enqueue }));
  const store = {
    load: jest.fn(async () => snapshot),
    channel: jest.fn(async (_, id) => ({ ...scope, id, active: true })),
    commit: jest.fn(async () => 'v2'),
  };
  const rules = { listingDecision: jest.fn(() => 'LISTED'), planPublications: jest.fn(() => plan) };
  const access = { checkPermission: jest.fn(async () => true), checkFeature: jest.fn(async () => true) };
  const options = { store, rules, access, host: { transaction }, now: () => 0, eventId: () => 'event-1' };
  return { snapshot, enqueue, transaction, store, access, rules, options, service: new CatalogService(options) };
}

const shared = require('../../../spec/catalog/vectors/service.json');

test.each(shared.cases)('shared catalog contract: $name', async row => {
  const f = fixture();
  const subject = row.variant ? variant : product;
  if (row.variant) {
    f.snapshot.variant = { id: variant.variantId, productId: row.parent ?? product.productId, rows: shared.variantRows };
  }
  Object.assign(f.snapshot, row.snapshot);
  f.transaction.mockImplementation(async (ctx, work) => work({ context: { ...ctx, ...row.context }, enqueue: f.enqueue }));
  f.access.checkPermission.mockResolvedValue(row.permission ?? true);
  f.access.checkFeature.mockResolvedValue(row.feature ?? true);
  f.store.channel.mockImplementation(async (_, id) => ({ ...scope, id, active: true, ...row.channel }));
  f.store.commit.mockResolvedValue(Object.hasOwn(row, 'revision') ? row.revision : 'v2');
  f.rules.planPublications.mockReturnValue(row.plan ?? shared.plan);
  const service = new CatalogService({ ...f.options, now: () => row.now ?? 0 });
  const result = service.change(context, { ...shared.command, subject, changes: row.changes ?? shared.command.changes });
  if (row.error) {
    await expect(result).rejects.toMatchObject({ code: row.error });
    expect(f.enqueue).not.toHaveBeenCalled();
  } else {
    await expect(result).resolves.toEqual({ revision: 'v2', plan: row.plan ?? shared.plan });
    expect(f.enqueue).toHaveBeenCalledTimes(1);
    expect(f.enqueue).toHaveBeenCalledWith(row.event);
  }
});

test.each(shared.invalid.map((input, index) => [index, input]))('shared malformed command %i', async (_, input) => {
  const f = fixture();
  await expect(f.service.change(context, input)).rejects.toMatchObject({ code: 'INVALID_COMMAND' });
  expect(f.transaction).not.toHaveBeenCalled();
});

test('product plans, compare-and-set and event use one organization-bound transaction', async () => {
  const f = fixture();
  expect(catalogManifest.namespace).toBe('catalog');
  const result = await f.service.change(context, command);
  expect(result).toEqual({ revision: 'v2', plan });
  expect(f.rules.planPublications).toHaveBeenCalledWith([], [change], 'patch', 0);
  expect(f.store.commit.mock.calls[0][0]).toBe(f.store.load.mock.calls[0][0]);
  expect(f.store.commit.mock.calls[0][1]).toEqual({ subject: product, expectedRevision: 'v1', plan, now: 0 });
  expect(f.enqueue).toHaveBeenCalledWith({
    type: 'catalog.publication-changed', version: 1, scope, eventId: 'event-1', correlationId: 'request-1',
    occurredAt: '1970-01-01T00:00:00.000Z',
    payload: { subject: product, revision: 'v2', upserts: [publication], removed: [] },
  });
});

test.each(['checkPermission', 'checkFeature'])('%s must explicitly allow every call', async gate => {
  for (const result of [false, undefined, 1, new Error('unavailable')]) {
    const f = fixture();
    f.access[gate].mockImplementation(async () => { if (result instanceof Error) throw result; return result; });
    await expect(f.service.change(context, command)).rejects.toMatchObject({ code: 'ACCESS_DENIED' });
    await expect(f.service.read(context, product)).rejects.toMatchObject({ code: 'ACCESS_DENIED' });
    expect(f.transaction).not.toHaveBeenCalled();
  }
});

test('missing organization fails before a transaction', async () => {
  const f = fixture();
  await expect(f.service.listing({ ...context, organizationId: undefined }, product, 'web'))
    .rejects.toMatchObject({ code: 'ACCESS_DENIED' });
  expect(f.transaction).not.toHaveBeenCalled();
});

test.each([
  { tenantId: 'Company' }, { organizationId: 'east' }, { productId: 'other' },
  { variant: { id: 'size', productId: 'item', rows: [] } },
])('a product read rejects a mismatched snapshot %p', async conflict => {
  const f = fixture();
  Object.assign(f.snapshot, conflict);
  await expect(f.service.read(context, product)).rejects.toMatchObject({ code: 'SUBJECT_NOT_FOUND' });
  expect(f.rules.listingDecision).not.toHaveBeenCalled();
});

test.each([null, { id: 'size', productId: 'other', rows: [] }, { id: 'wrong', productId: 'item', rows: [] }])(
  'a variant must belong to this product %p', async row => {
    const f = fixture();
    f.snapshot.variant = row;
    await expect(f.service.change(context, { ...command, subject: variant })).rejects.toMatchObject({ code: 'SUBJECT_NOT_FOUND' });
    expect(f.store.commit).not.toHaveBeenCalled();
  });

test('listing sends all variant rows to the rules, even if a different channel is requested', async () => {
  const f = fixture();
  const restriction = { ...publication, channelId: 'counter', status: 'DRAFT' };
  f.snapshot.product = [publication];
  f.snapshot.variant = { id: 'size', productId: 'item', rows: [restriction] };
  f.rules.listingDecision.mockReturnValue('VARIANT_UNPUBLISHED');
  await expect(f.service.listing(context, variant, 'web')).resolves.toBe('VARIANT_UNPUBLISHED');
  expect(f.rules.listingDecision).toHaveBeenCalledWith({
    channelId: 'web', enabled: true, lifecycleActive: true, product: [publication], variant: [restriction],
  });
  expect(f.access.checkPermission).toHaveBeenCalledWith(expect.anything(), 'catalog.products.view');
  expect(f.access.checkFeature).toHaveBeenCalledWith(expect.anything(), 'catalog.enabled');
  expect(f.store.commit).not.toHaveBeenCalled();
});

test('an empty variant replacement forwards every removal and a single event', async () => {
  const f = fixture();
  f.snapshot.variant = { id: 'size', productId: 'item', rows: [publication] };
  f.rules.planPublications.mockReturnValue({ upserts: [], removed: ['web'] });
  const result = await f.service.change(context, { ...command, subject: variant, changes: [] });
  expect(f.rules.planPublications).toHaveBeenCalledWith([publication], [], 'replace', 0);
  expect(result.plan).toEqual({ upserts: [], removed: ['web'] });
  expect(f.enqueue).toHaveBeenCalledTimes(1);
  expect(f.access.checkPermission).toHaveBeenCalledWith(expect.anything(), 'catalog.products.edit');
});

test.each([null, { active: false }, { id: 'other' }, { tenantId: 'sibling' }, { organizationId: 'sibling' }])(
  'unknown, disabled or out-of-scope channels refuse the entire plan %p', async conflict => {
    const f = fixture();
    const next = { ...change, channelId: 'counter' };
    f.rules.planPublications.mockReturnValue({ upserts: [publication, { ...publication, ...next }], removed: [] });
    f.store.channel.mockImplementation(async (_, id) => id === 'web' ? { ...scope, id, active: true } :
      conflict === null ? null : { ...scope, id, active: true, ...conflict });
    await expect(f.service.change(context, { ...command, changes: [change, next] }))
      .rejects.toMatchObject({ code: 'CHANNEL_NOT_FOUND' });
    expect(f.store.commit).not.toHaveBeenCalled();
    expect(f.enqueue).not.toHaveBeenCalled();
  });

test.each([
  { ...command, tenantId: 'sibling' }, { ...command, subject: { ...product, organizationId: 'east' } },
  { ...command, subject: { productId: 'item', variantId: undefined } },
  { ...command, changes: [{ ...change, organizationId: 'east' }] },
  { ...command, changes: new Array(1) }, { ...command, changes: [null] },
  { ...command, changes: [Object.defineProperty({}, 'channelId', { get() { throw Error('getter'); } })] },
])('only declared command fields are accepted %#', async input => {
  const f = fixture();
  await expect(f.service.change(context, input)).rejects.toMatchObject({ code: 'INVALID_COMMAND' });
  expect(f.transaction).not.toHaveBeenCalled();
});

test('command, context, snapshot and plan cannot be changed across awaits', async () => {
  const f = fixture();
  const input = structuredClone(command);
  const ctx = structuredClone(context);
  const pending = f.service.change(ctx, input);
  input.subject.productId = 'other';
  input.changes[0].channelId = 'other';
  ctx.organizationId = 'east';
  const result = await pending;
  expect(f.store.load.mock.calls[0][1]).toEqual(product);
  expect(f.transaction.mock.calls[0][0]).toEqual(context);
  expect(f.rules.planPublications.mock.calls[0][1]).toEqual([change]);
  expect(Object.isFrozen(result.plan.upserts[0])).toBe(true);
  const snapshot = await f.service.read(context, product);
  f.snapshot.product.push(publication);
  expect(snapshot.product).toEqual([]);
  expect(Object.isFrozen(snapshot.product)).toBe(true);
});

test('stale snapshots fail before planning and a lost race produces no event', async () => {
  const f = fixture();
  await expect(f.service.change(context, { ...command, expectedRevision: 'stale' })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  expect(f.rules.planPublications).not.toHaveBeenCalled();
  f.store.commit.mockResolvedValue(null);
  await expect(f.service.change(context, command)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  expect(f.enqueue).not.toHaveBeenCalled();
});
test.each(['v1', '', undefined])('invalid returned revision %p refuses the write', async result => {
  const f = fixture();
  f.store.commit.mockResolvedValue(result);
  await expect(f.service.change(context, command)).rejects.toMatchObject({ code: 'INVALID_COMMIT' });
  expect(f.enqueue).not.toHaveBeenCalled();
});
test.each([
  { upserts: [], removed: [] }, { ...plan, removed: ['other'] },
  { ...plan, upserts: [{ ...publication, channelId: 'foreign' }] },
  { ...plan, upserts: [{ ...publication, status: 'DRAFT' }] },
  { ...plan, upserts: [{ ...publication, publishedAt: NaN }] },
])('a mismatched plan cannot reach the writer %#', async value => {
  const f = fixture();
  f.rules.planPublications.mockReturnValue(value);
  await expect(f.service.change(context, command)).rejects.toMatchObject({ code: 'INVALID_PLAN' });
  expect(f.store.commit).not.toHaveBeenCalled();
  expect(f.enqueue).not.toHaveBeenCalled();
});

test('transaction host rolls back writes if the outbox rejects, and commits them together on retry', async () => {
  const { createOrmHost } = require('@ever-co/nestjs-orm');
  const f = fixture();
  let state = { writes: [], events: [] };
  let fail = true;
  const host = createOrmHost({
    driver: { kind: 'typeorm', dialect: 'postgres', connection: {},
      async transaction(work) {
        const pending = structuredClone(state);
        const result = await work(pending);
        state = pending;
        return result;
      } },
    outbox: { async enqueue(manager, event) {
      manager.events.push(event);
      if (fail) throw new Error('delivery refused');
    } },
  });
  const binding = host.bind('organization', manager => ({
    fields: ['id'], insert: async row => { manager.writes.push(row); return row; },
  }));
  f.store.commit.mockImplementation(async (unit, write) => {
    await unit.repository(binding).insert({ id: write.subject.productId });
    return 'v2';
  });
  const service = new CatalogService({ ...f.options, host });
  await expect(service.change(context, command)).rejects.toThrow('delivery refused');
  expect(state).toEqual({ writes: [], events: [] });
  fail = false;
  await service.change(context, command);
  expect(state.writes).toEqual([{ ...scope, id: 'item' }]);
  expect(state.events).toHaveLength(1);
  expect(state.events[0].scope).toEqual(scope);
});

test('only one writer can consume a shared revision', async () => {
  const f = fixture();
  let version = 'v1';
  let release;
  const barrier = new Promise(resolve => { release = resolve; });
  f.store.commit.mockImplementation(async (_, write) => {
    if (f.store.commit.mock.calls.length === 2) release();
    await barrier;
    if (version !== write.expectedRevision) return null;
    version = 'v2';
    return version;
  });
  const result = await Promise.allSettled([f.service.change(context, command), f.service.change(context, command)]);
  expect(result.filter(item => item.status === 'fulfilled')).toHaveLength(1);
  expect(result.find(item => item.status === 'rejected').reason.code).toBe('REVISION_CONFLICT');
  expect(f.enqueue).toHaveBeenCalledTimes(1);
});

test('an omitted variant channel must appear in the removal plan', async () => {
  const f = fixture();
  f.snapshot.variant = { id: 'size', productId: 'item', rows: [publication] };
  f.rules.planPublications.mockReturnValue({ upserts: [], removed: [] });
  await expect(f.service.change(context, { ...command, subject: variant, changes: [] }))
    .rejects.toMatchObject({ code: 'INVALID_PLAN' });
  expect(f.store.commit).not.toHaveBeenCalled();
});

test.each([{ tenantId: 'other' }, { organizationId: 'east' }, { actor: { id: 'other', kind: 'user' } },
  { correlationId: 'other' }])('a transaction cannot substitute the authorized caller %p', async changed => {
  const f = fixture();
  f.transaction.mockImplementation((ctx, work) => work({ context: { ...ctx, ...changed }, enqueue: f.enqueue }));
  await expect(f.service.change(context, command)).rejects.toMatchObject({ code: 'ACCESS_DENIED' });
  expect(f.store.load).not.toHaveBeenCalled();
});

test('sync and async Nest registrations keep their stores and policies separate', async () => {
  const { CatalogModule } = require('../dist/index.cjs');
  const { Module } = require('@nestjs/common');
  const { NestFactory } = require('@nestjs/core');
  const a = fixture(), b = fixture();
  b.snapshot.revision = 'b1';
  const CONFIG = Symbol('configuration');
  class Settings {}
  Module({ providers: [{ provide: CONFIG, useValue: b.options }], exports: [CONFIG] })(Settings);
  const first = await NestFactory.createApplicationContext(CatalogModule.forRoot(a.options),
    { logger: false, abortOnError: false });
  try {
    const second = await NestFactory.createApplicationContext(CatalogModule.forRootAsync({
      imports: [Settings], inject: [CONFIG], useFactory: async options => options,
    }), { logger: false, abortOnError: false });
    try {
      const results = await Promise.all([first, second, first, second].map(app => app.get(CatalogService).read(context, product)));
      expect(results.map(row => row.revision)).toEqual(['v1', 'b1', 'v1', 'b1']);
      expect(a.access.checkPermission).toHaveBeenCalledTimes(2);
      expect(b.access.checkPermission).toHaveBeenCalledTimes(2);
    } finally { await second.close(); }
  } finally { await first.close(); }
});
