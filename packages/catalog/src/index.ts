// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { Module, type DynamicModule, type FactoryProvider, type ModuleMetadata } from '@nestjs/common';
import { isAllowed, type AccessPolicy } from '@ever-co/nestjs-access';
import { createExecutionContext, type ExecutionContext } from '@ever-co/nestjs-context';
import { defineModuleManifest, type ModuleManifest } from '@ever-co/nestjs-module';
import type { OrmHost, UnitOfWork } from '@ever-co/nestjs-orm';

const VIEW = 'catalog.products.view';
const EDIT = 'catalog.products.edit';
const VIEW_PRICES = 'catalog.prices.view';
const VIEW_COSTS = 'catalog.costs.view';
const ENABLED = 'catalog.enabled';
export const catalogManifest: ModuleManifest = defineModuleManifest({
  namespace: 'catalog', entities: [], migrations: [], requires: [],
  permissions: [VIEW, EDIT, VIEW_PRICES, VIEW_COSTS], features: [ENABLED], schema: '',
});

export type PublicationStatus = 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
export type ListingDecision =
  | 'PRODUCT_DISABLED' | 'PRODUCT_INACTIVE' | 'PRODUCT_UNPUBLISHED' | 'VARIANT_UNPUBLISHED' | 'LISTED';
export interface PublicationSubject {
  readonly productId: string;
  /** Omit for a product patch. A variant command replaces all of that variant's channels. */
  readonly variantId?: string;
}
export interface PublicationChange {
  readonly channelId: string;
  readonly status: PublicationStatus;
  readonly firstPublishedAt?: number | null;
}
export interface Publication {
  readonly channelId: string;
  readonly status: PublicationStatus;
  readonly publishedAt: number | null;
  readonly unpublishedAt: number | null;
}
export interface PublicationPlan {
  readonly upserts: readonly Publication[];
  readonly removed: readonly string[];
}
/** Supply the publication primitive through this port. No second implementation lives in the module. */
export interface PublicationRules {
  listingDecision(input: {
    readonly channelId: string;
    readonly enabled: boolean;
    readonly lifecycleActive: boolean;
    readonly product: readonly Publication[];
    readonly variant: readonly Publication[];
  }): ListingDecision;
  planPublications(
    current: readonly Publication[], changes: readonly PublicationChange[], mode: 'patch' | 'replace', now: number,
  ): PublicationPlan;
}

export interface CatalogScope {
  readonly tenantId: string;
  readonly organizationId: string;
}
export interface CatalogChannel extends CatalogScope {
  readonly id: string;
  readonly active: boolean;
}
export interface CatalogSnapshot extends CatalogScope {
  readonly productId: string;
  /** Opaque token covering the product, its variants and all publication rows. */
  readonly revision: string;
  readonly enabled: boolean;
  readonly lifecycleActive: boolean;
  readonly product: readonly Publication[];
  readonly variant: {
    readonly id: string;
    readonly productId: string;
    /** Include every channel, even when the caller asks about only one of them. */
    readonly rows: readonly Publication[];
  } | null;
}
export interface PublicationCommand {
  readonly subject: PublicationSubject;
  readonly expectedRevision: string;
  readonly changes: readonly PublicationChange[];
}
export interface PublicationWrite {
  readonly subject: PublicationSubject;
  readonly expectedRevision: string;
  readonly plan: PublicationPlan;
  readonly now: number;
}
export interface PublicationResult {
  readonly revision: string;
  readonly plan: PublicationPlan;
}
export interface PublicationReader {
  load(unit: UnitOfWork, subject: PublicationSubject): Promise<CatalogSnapshot | null>;
  channel(unit: UnitOfWork, id: string): Promise<CatalogChannel | null>;
}
export interface PublicationStore extends PublicationReader {
  /** Apply only on a matching revision. Return a fresh revision or null on conflict. Never commit the transaction here. */
  commit(unit: UnitOfWork, write: PublicationWrite): Promise<string | null>;
}
export interface CatalogOptions {
  readonly host: Pick<OrmHost<unknown>, 'transaction'>;
  readonly store: PublicationStore;
  readonly access: AccessPolicy;
  readonly rules: PublicationRules;
  readonly now: () => number;
  readonly eventId: () => string;
}
export interface AsyncCatalogOptions extends Pick<ModuleMetadata, 'imports'>,
  Pick<FactoryProvider<CatalogOptions>, 'useFactory' | 'inject'> {}

export type CatalogErrorCode = 'ACCESS_DENIED' | 'SUBJECT_NOT_FOUND' | 'CHANNEL_NOT_FOUND' |
  'REVISION_CONFLICT' | 'INVALID_COMMAND' | 'INVALID_SNAPSHOT' | 'INVALID_PLAN' | 'INVALID_COMMIT';
export class CatalogError extends Error {
  constructor(public readonly code: CatalogErrorCode) {
    super(code);
    this.name = 'CatalogError';
  }
}

function requireThat(value: unknown, code: CatalogErrorCode): asserts value {
  if (!value) throw new CatalogError(code);
}

function id(value: string, code: CatalogErrorCode = 'INVALID_COMMAND'): string {
  requireThat(typeof value === 'string' && value.length && value.trim() === value && !/\p{Cc}/u.test(value), code);
  return value;
}

function fields(value: object, required: string[], optional: string[] = []): void {
  requireThat(value && typeof value === 'object' && !Array.isArray(value), 'INVALID_COMMAND');
  const proto = Object.getPrototypeOf(value);
  requireThat((proto === null || Object.getPrototypeOf(proto) === null) && required.every(key => Object.hasOwn(value, key)), 'INVALID_COMMAND');
  for (const key of Reflect.ownKeys(value)) {
    const property = Object.getOwnPropertyDescriptor(value, key);
    requireThat(typeof key === 'string' && (required.includes(key) || optional.includes(key)) &&
      property?.enumerable && 'value' in property, 'INVALID_COMMAND');
  }
}

function subjectOf(value: PublicationSubject): PublicationSubject {
  fields(value, ['productId'], ['variantId']);
  const productId = id(value.productId);
  return Object.freeze(Object.hasOwn(value, 'variantId')
    ? { productId, variantId: id(value.variantId!) } : { productId });
}

function copyChanges(changes: readonly PublicationChange[]): readonly PublicationChange[] {
  requireThat(Array.isArray(changes), 'INVALID_COMMAND');
  const result: PublicationChange[] = [];
  for (let i = 0; i < changes.length; i++) {
    const property = Object.getOwnPropertyDescriptor(changes, i);
    requireThat(property && 'value' in property, 'INVALID_COMMAND');
    const row: PublicationChange = property.value;
    fields(row, ['channelId', 'status'], ['firstPublishedAt']);
    const { channelId, status } = row;
    const firstPublishedAt = Object.hasOwn(row, 'firstPublishedAt') ? row.firstPublishedAt : undefined;
    requireThat(typeof channelId === 'string' && typeof status === 'string' &&
      (firstPublishedAt == null || typeof firstPublishedAt === 'number'), 'INVALID_COMMAND');
    result.push(Object.freeze({ channelId, status, ...(firstPublishedAt === undefined ? {} : { firstPublishedAt }) }));
  }
  return Object.freeze(result);
}

function rowsOf(rows: readonly Publication[], code: 'INVALID_SNAPSHOT' | 'INVALID_PLAN') {
  requireThat(Array.isArray(rows), code);
  const seen = new Set<string>();
  const result: Publication[] = [];
  for (const row of rows) {
    requireThat(row && typeof row === 'object', code);
    const { channelId, status, publishedAt, unpublishedAt } = row;
    requireThat(!seen.has(id(channelId, code)) && ['ACTIVE', 'ARCHIVED', 'DRAFT'].includes(status) &&
      (publishedAt === null || Number.isSafeInteger(publishedAt)) &&
      (unpublishedAt === null || Number.isSafeInteger(unpublishedAt)), code);
    seen.add(channelId);
    result.push(Object.freeze({ channelId, status, publishedAt, unpublishedAt }));
  }
  return Object.freeze(result);
}

function sameScope(ctx: ExecutionContext, row: CatalogScope) {
  return row.tenantId === ctx.tenantId && row.organizationId === ctx.organizationId;
}

function requireSameContext(ctx: ExecutionContext, unit: UnitOfWork) {
  requireThat(unit.context.tenantId === ctx.tenantId && unit.context.organizationId === ctx.organizationId &&
    unit.context.actor.kind === ctx.actor.kind && unit.context.actor.id === ctx.actor.id &&
    unit.context.correlationId === ctx.correlationId, 'ACCESS_DENIED');
}

const OPTIONS = Symbol('catalog.options');

export class CatalogService {
  private readonly options: CatalogOptions;

  constructor(options: CatalogOptions) {
    this.options = Object.freeze({ ...options });
  }

  private async run<T>(input: ExecutionContext, subject: PublicationSubject, permission: string,
    work: (unit: UnitOfWork, snapshot: CatalogSnapshot) => Promise<T>): Promise<T> {
    const ctx = createExecutionContext(input);
    requireThat(ctx.organizationId && await isAllowed(catalogManifest, ctx, {
      allOf: [permission], features: [ENABLED],
    }, this.options.access), 'ACCESS_DENIED');
    return this.options.host.transaction(ctx, async unit => {
      requireSameContext(ctx, unit);
      const loaded = await this.options.store.load(unit, subject);
      requireThat(loaded && sameScope(ctx, loaded) && loaded.productId === subject.productId, 'SUBJECT_NOT_FOUND');
      const { enabled, lifecycleActive, variant } = loaded;
      requireThat(typeof enabled === 'boolean' && typeof lifecycleActive === 'boolean', 'INVALID_SNAPSHOT');
      requireThat(subject.variantId === undefined ? variant === null :
        variant && variant.id === subject.variantId && variant.productId === subject.productId, 'SUBJECT_NOT_FOUND');
      const snapshot: CatalogSnapshot = Object.freeze({
        tenantId: ctx.tenantId, organizationId: ctx.organizationId!, productId: subject.productId,
        revision: id(loaded.revision, 'INVALID_SNAPSHOT'), enabled, lifecycleActive,
        product: rowsOf(loaded.product, 'INVALID_SNAPSHOT'),
        variant: variant === null ? null : Object.freeze({ id: variant.id, productId: subject.productId,
          rows: rowsOf(variant.rows, 'INVALID_SNAPSHOT') }),
      });
      return work(unit, snapshot);
    });
  }

  private async channel(unit: UnitOfWork, channelId: string, active: boolean): Promise<void> {
    const row = await this.options.store.channel(unit, channelId);
    requireThat(row && sameScope(unit.context, row) && row.id === channelId &&
      typeof row.active === 'boolean' && (!active || row.active), 'CHANNEL_NOT_FOUND');
  }

  async read(context: ExecutionContext, input: PublicationSubject): Promise<CatalogSnapshot> {
    return this.run(context, subjectOf(input), VIEW, async (_, snapshot) => snapshot);
  }

  async listing(context: ExecutionContext, input: PublicationSubject, channelId: string): Promise<ListingDecision> {
    const subject = subjectOf(input);
    id(channelId);
    return this.run(context, subject, VIEW, async (unit, snapshot) => {
      await this.channel(unit, channelId, true);
      const { enabled, lifecycleActive, product, variant } = snapshot;
      return this.options.rules.listingDecision({
        enabled, lifecycleActive, channelId, product, variant: variant?.rows ?? [],
      });
    });
  }

  async change(context: ExecutionContext, input: PublicationCommand): Promise<PublicationResult> {
    fields(input, ['subject', 'expectedRevision', 'changes']);
    const subject = subjectOf(input.subject);
    const expectedRevision = id(input.expectedRevision);
    const changes = copyChanges(input.changes);
    return this.run(context, subject, EDIT, async (unit, snapshot) => {
      requireThat(snapshot.revision === expectedRevision, 'REVISION_CONFLICT');
      const now = this.options.now();
      requireThat(Number.isSafeInteger(now) && Number.isFinite(new Date(now).getTime()), 'INVALID_COMMAND');
      const current = snapshot.variant?.rows ?? snapshot.product;
      const raw = this.options.rules.planPublications(current, changes, snapshot.variant ? 'replace' : 'patch', now);
      requireThat(raw && typeof raw === 'object', 'INVALID_PLAN');
      const upserts = rowsOf(raw.upserts, 'INVALID_PLAN');
      requireThat(Array.isArray(raw.removed), 'INVALID_PLAN');
      const removed = Object.freeze([...raw.removed] as string[]);
      const kept = new Set(upserts.map(row => row.channelId));
      const omissions = snapshot.variant ? current.filter(row => !kept.has(row.channelId)) : [];
      requireThat((snapshot.variant !== null || upserts.length > 0) && upserts.length === changes.length && changes.every((change, i) =>
        upserts[i]?.channelId === change.channelId && upserts[i]?.status === change.status) &&
        removed.length === omissions.length && omissions.every((row, i) => row.channelId === removed[i]), 'INVALID_PLAN');
      const plan = Object.freeze({ upserts, removed });
      for (const row of upserts) await this.channel(unit, row.channelId, row.status === 'ACTIVE');
      const eventId = id(this.options.eventId(), 'INVALID_COMMAND');
      const revision = await this.options.store.commit(unit, Object.freeze({ subject, expectedRevision, plan, now }));
      requireThat(revision !== null, 'REVISION_CONFLICT');
      requireThat(id(revision, 'INVALID_COMMIT') !== expectedRevision, 'INVALID_COMMIT');
      await unit.enqueue({
        type: 'catalog.publication-changed', version: 1, eventId, correlationId: unit.context.correlationId,
        occurredAt: new Date(now).toISOString(),
        scope: { tenantId: snapshot.tenantId, organizationId: snapshot.organizationId },
        payload: { subject: { ...subject }, revision, upserts: upserts.map(row => ({ ...row })), removed },
      });
      return Object.freeze({ revision, plan });
    });
  }
}

export class CatalogModule {
  static forRoot(options: CatalogOptions): DynamicModule {
    return { module: CatalogModule, providers: [{ provide: OPTIONS, useValue: Object.freeze({ ...options }) }] };
  }
  static forRootAsync(options: AsyncCatalogOptions): DynamicModule {
    const { imports = [], inject = [], useFactory } = options;
    return { module: CatalogModule, imports: [...imports], providers: [{ provide: OPTIONS, inject: [...inject], useFactory }] };
  }
}
Module({
  providers: [{ provide: CatalogService, inject: [OPTIONS], useFactory: (options: CatalogOptions) => new CatalogService(options) }],
  exports: [CatalogService],
})(CatalogModule);

/** A scoped projection. Amounts retain the host's exact decimal text. */
export interface CatalogPrice extends CatalogScope {
  readonly variantId: string;
  readonly retailPrice: string | null;
  readonly retailPriceCurrency: string | null;
  readonly unitCost: string | null;
  readonly unitCostCurrency: string | null;
}
export interface CatalogPriceStore {
  /** One batch in this unit. Omit unknown keys and return at most one row per exact ID. */
  loadPrices(unit: UnitOfWork, variantIds: readonly string[]): Promise<readonly CatalogPrice[]>;
}
export interface CatalogPriceOptions {
  readonly host: Pick<OrmHost<unknown>, 'transaction'>;
  readonly access: AccessPolicy;
  readonly store: CatalogPriceStore;
}
export interface AsyncCatalogPriceOptions extends Pick<ModuleMetadata, 'imports'>,
  Pick<FactoryProvider<CatalogPriceOptions>, 'inject' | 'useFactory'> {}

const PRICE_OPTIONS = Symbol('catalog.price-options');

function priceField(value: string | null) {
  return value === null ? null : id(value, 'INVALID_SNAPSHOT');
}

/** Read the explicit catalog inputs for a pricing operation. No fallback or quote calculation. */
export class CatalogPriceReader {
  private readonly options: CatalogPriceOptions;

  constructor(options: CatalogPriceOptions) {
    this.options = Object.freeze({ ...options });
  }

  async read(input: ExecutionContext, variantIds: readonly string[], existing?: UnitOfWork): Promise<readonly CatalogPrice[]> {
    const ctx = createExecutionContext(input);
    requireThat(Array.isArray(variantIds), 'INVALID_COMMAND');
    const requested = new Set<string>();
    for (const variantId of variantIds) requested.add(id(variantId));
    const keys = Object.freeze([...requested]);
    requireThat(ctx.organizationId && await isAllowed(catalogManifest, ctx, {
      allOf: [VIEW_PRICES, VIEW_COSTS], features: [ENABLED],
    }, this.options.access), 'ACCESS_DENIED');
    if (!keys.length) return Object.freeze([]);

    return this.options.host.transaction(ctx, async unit => {
      requireSameContext(ctx, unit);
      const rows = await this.options.store.loadPrices(unit, keys);
      requireThat(Array.isArray(rows), 'INVALID_SNAPSHOT');
      const prices = new Map<string, CatalogPrice>();
      for (const row of rows) {
        requireThat(row && typeof row === 'object', 'INVALID_SNAPSHOT');
        const { tenantId, organizationId, variantId, retailPrice, retailPriceCurrency, unitCost, unitCostCurrency } = row;
        requireThat(sameScope(ctx, { tenantId, organizationId }) && requested.has(variantId) &&
          !prices.has(variantId), 'INVALID_SNAPSHOT');
        prices.set(variantId, Object.freeze({
          tenantId, organizationId, variantId,
          retailPrice: priceField(retailPrice), retailPriceCurrency: priceField(retailPriceCurrency),
          unitCost: priceField(unitCost), unitCostCurrency: priceField(unitCostCurrency),
        }));
      }
      return Object.freeze(keys.flatMap(key => prices.get(key) ?? []));
    }, existing);
  }
}

export class CatalogPriceModule {
  static forRoot(options: CatalogPriceOptions): DynamicModule {
    return { module: CatalogPriceModule, providers: [{ provide: PRICE_OPTIONS, useValue: Object.freeze({ ...options }) }] };
  }
  static forRootAsync(options: AsyncCatalogPriceOptions): DynamicModule {
    const { imports = [], inject = [], useFactory } = options;
    return { module: CatalogPriceModule, imports: [...imports], providers: [{ provide: PRICE_OPTIONS, inject: [...inject], useFactory }] };
  }
}
Module({
  providers: [{ provide: CatalogPriceReader, inject: [PRICE_OPTIONS],
    useFactory: (options: CatalogPriceOptions) => new CatalogPriceReader(options) }],
  exports: [CatalogPriceReader],
})(CatalogPriceModule);
