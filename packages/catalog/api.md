# API report

## dist/index.d.cts

```ts
import { DynamicModule, FactoryProvider, ModuleMetadata } from "@nestjs/common";
import { AccessPolicy } from "@ever-co/nestjs-access";
import { ExecutionContext } from "@ever-co/nestjs-context";
import { ModuleManifest } from "@ever-co/nestjs-module";
import { OrmHost, UnitOfWork } from "@ever-co/nestjs-orm";
export declare const catalogManifest: ModuleManifest;
export type PublicationStatus = 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
export type ListingDecision = 'PRODUCT_DISABLED' | 'PRODUCT_INACTIVE' | 'PRODUCT_UNPUBLISHED' | 'VARIANT_UNPUBLISHED' | 'LISTED';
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
  planPublications(current: readonly Publication[], changes: readonly PublicationChange[], mode: 'patch' | 'replace', now: number): PublicationPlan;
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
export interface AsyncCatalogOptions extends Pick<ModuleMetadata, 'imports'>, Pick<FactoryProvider<CatalogOptions>, 'useFactory' | 'inject'> {}
export type CatalogErrorCode = 'ACCESS_DENIED' | 'SUBJECT_NOT_FOUND' | 'CHANNEL_NOT_FOUND' | 'REVISION_CONFLICT' | 'INVALID_COMMAND' | 'INVALID_SNAPSHOT' | 'INVALID_PLAN' | 'INVALID_COMMIT';
export declare class CatalogError extends Error {
  readonly code: CatalogErrorCode;
  constructor(code: CatalogErrorCode);
}
export declare class CatalogService {
  private readonly options;
  constructor(options: CatalogOptions);
  private run;
  private channel;
  read(context: ExecutionContext, input: PublicationSubject): Promise<CatalogSnapshot>;
  listing(context: ExecutionContext, input: PublicationSubject, channelId: string): Promise<ListingDecision>;
  change(context: ExecutionContext, input: PublicationCommand): Promise<PublicationResult>;
}
export declare class CatalogModule {
  static forRoot(options: CatalogOptions): DynamicModule;
  static forRootAsync(options: AsyncCatalogOptions): DynamicModule;
}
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
export interface AsyncCatalogPriceOptions extends Pick<ModuleMetadata, 'imports'>, Pick<FactoryProvider<CatalogPriceOptions>, 'inject' | 'useFactory'> {}
/** Read the explicit catalog inputs for a pricing operation. No fallback or quote calculation. */
export declare class CatalogPriceReader {
  private readonly options;
  constructor(options: CatalogPriceOptions);
  read(input: ExecutionContext, variantIds: readonly string[], existing?: UnitOfWork): Promise<readonly CatalogPrice[]>;
}
export declare class CatalogPriceModule {
  static forRoot(options: CatalogPriceOptions): DynamicModule;
  static forRootAsync(options: AsyncCatalogPriceOptions): DynamicModule;
}
```

## dist/index.d.ts

```ts
import { DynamicModule, FactoryProvider, ModuleMetadata } from "@nestjs/common";
import { AccessPolicy } from "@ever-co/nestjs-access";
import { ExecutionContext } from "@ever-co/nestjs-context";
import { ModuleManifest } from "@ever-co/nestjs-module";
import { OrmHost, UnitOfWork } from "@ever-co/nestjs-orm";
export declare const catalogManifest: ModuleManifest;
export type PublicationStatus = 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
export type ListingDecision = 'PRODUCT_DISABLED' | 'PRODUCT_INACTIVE' | 'PRODUCT_UNPUBLISHED' | 'VARIANT_UNPUBLISHED' | 'LISTED';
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
  planPublications(current: readonly Publication[], changes: readonly PublicationChange[], mode: 'patch' | 'replace', now: number): PublicationPlan;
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
export interface AsyncCatalogOptions extends Pick<ModuleMetadata, 'imports'>, Pick<FactoryProvider<CatalogOptions>, 'useFactory' | 'inject'> {}
export type CatalogErrorCode = 'ACCESS_DENIED' | 'SUBJECT_NOT_FOUND' | 'CHANNEL_NOT_FOUND' | 'REVISION_CONFLICT' | 'INVALID_COMMAND' | 'INVALID_SNAPSHOT' | 'INVALID_PLAN' | 'INVALID_COMMIT';
export declare class CatalogError extends Error {
  readonly code: CatalogErrorCode;
  constructor(code: CatalogErrorCode);
}
export declare class CatalogService {
  private readonly options;
  constructor(options: CatalogOptions);
  private run;
  private channel;
  read(context: ExecutionContext, input: PublicationSubject): Promise<CatalogSnapshot>;
  listing(context: ExecutionContext, input: PublicationSubject, channelId: string): Promise<ListingDecision>;
  change(context: ExecutionContext, input: PublicationCommand): Promise<PublicationResult>;
}
export declare class CatalogModule {
  static forRoot(options: CatalogOptions): DynamicModule;
  static forRootAsync(options: AsyncCatalogOptions): DynamicModule;
}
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
export interface AsyncCatalogPriceOptions extends Pick<ModuleMetadata, 'imports'>, Pick<FactoryProvider<CatalogPriceOptions>, 'inject' | 'useFactory'> {}
/** Read the explicit catalog inputs for a pricing operation. No fallback or quote calculation. */
export declare class CatalogPriceReader {
  private readonly options;
  constructor(options: CatalogPriceOptions);
  read(input: ExecutionContext, variantIds: readonly string[], existing?: UnitOfWork): Promise<readonly CatalogPrice[]>;
}
export declare class CatalogPriceModule {
  static forRoot(options: CatalogPriceOptions): DynamicModule;
  static forRootAsync(options: AsyncCatalogPriceOptions): DynamicModule;
}
```
