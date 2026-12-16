# API report

## dist/index.d.cts

```ts
import { DynamicModule, FactoryProvider, ModuleMetadata } from "@nestjs/common";
import { CurrencyCode, CurrencyPrecision, DecimalString, IMoneyDisplayOptions, Money, RoundingMode, RoundingStrategy, RoundingStrategyRegistry } from "@ever-co/money";
import { ModuleManifest } from "@ever-co/nestjs-module";
export declare const moneyManifest: ModuleManifest;
export interface MoneyOptions {
  /** Default display settings for this Nest application. Per-call options take precedence. */
  readonly display?: Readonly<IMoneyDisplayOptions>;
}
export interface AsyncMoneyOptions extends Pick<ModuleMetadata, 'imports'>, Pick<FactoryProvider<MoneyOptions>, 'useFactory' | 'inject'> {}
/** Injectable facade over the same arithmetic and registries used by direct callers. */
export declare class MoneyService {
  private readonly display;
  constructor(options?: MoneyOptions);
  /** @returns The currency precision table in use. */
  get precision(): CurrencyPrecision;
  /** @returns The rounding strategy registry in use. */
  get strategies(): RoundingStrategyRegistry;
  /** @returns The active rounding strategy. */
  get roundingStrategy(): RoundingStrategy;
  /**
   * @param currency The currency code.
   * @returns Its decimal places.
   */
  decimalsFor(currency: CurrencyCode): number;
  /**
   * @param amount The exact amount.
   * @param currency The currency it is expressed in.
   * @returns The value.
   */
  of(amount: DecimalString | number | bigint, currency: CurrencyCode): Money;
  /**
   * @param currency The currency the zero is expressed in.
   * @returns Zero in that currency.
   */
  zero(currency: CurrencyCode): Money;
  /**
   * @param amount The stored amount, or null when the column is null.
   * @param currency The currency it is expressed in.
   * @returns The value.
   */
  fromStorage(amount: DecimalString | number | null | undefined, currency: CurrencyCode): Money;
  /**
   * @param values The values to total.
   * @param currency The currency they are expressed in.
   * @returns The exact sum.
   */
  sum(values: readonly Money[], currency: CurrencyCode): Money;
  /**
   * Splits an amount across weights so that the parts sum back to it.
   *
   * @param amount The whole being split.
   * @param currency The currency it is expressed in.
   * @param weights The shares.
   * @returns One value per weight.
   */
  allocate(amount: DecimalString, currency: CurrencyCode, weights: readonly DecimalString[]): Money[];
  /**
   * @param amount The value to round.
   * @param currency The currency it is expressed in.
   * @param mode How a value that is not exact at the currency's scale is resolved.
   * @returns The value at the currency's scale.
   */
  round(amount: DecimalString, currency: CurrencyCode, mode?: RoundingMode): Money;
  /**
   * @param left One value.
   * @param right Another value.
   * @returns -1, 0 or 1.
   */
  compare(left: DecimalString, right: DecimalString, currency: CurrencyCode): -1 | 0 | 1;
  /**
   * @param value The value to render.
   * @param options How to render it.
   * @returns The rendered value.
   */
  format(value: Money, options?: IMoneyDisplayOptions): string;
  /**
   * Registers a rounding strategy an installation supplies.
   *
   * @param strategy The strategy to register. Registering an existing key replaces it.
   */
  registerRoundingStrategy(strategy: RoundingStrategy): void;
  /**
   * Selects the active rounding strategy.
   *
   * @param key The key to activate.
   * @throws Error when nothing is registered under the key.
   */
  useRoundingStrategy(key: string): void;
  /**
   * Registers or overrides a currency's decimal places.
   *
   * @param currency The currency code.
   * @param decimals Its decimal places.
   */
  registerCurrencyPrecision(currency: CurrencyCode, decimals: number): void;
}
/** Import once per application. Direct imports preserve the zero-configuration service. */
export declare class MoneyModule {
  static forRoot(options?: MoneyOptions): DynamicModule;
  static forRootAsync(options: AsyncMoneyOptions): DynamicModule;
}
```

## dist/index.d.ts

```ts
import { DynamicModule, FactoryProvider, ModuleMetadata } from "@nestjs/common";
import { CurrencyCode, CurrencyPrecision, DecimalString, IMoneyDisplayOptions, Money, RoundingMode, RoundingStrategy, RoundingStrategyRegistry } from "@ever-co/money";
import { ModuleManifest } from "@ever-co/nestjs-module";
export declare const moneyManifest: ModuleManifest;
export interface MoneyOptions {
  /** Default display settings for this Nest application. Per-call options take precedence. */
  readonly display?: Readonly<IMoneyDisplayOptions>;
}
export interface AsyncMoneyOptions extends Pick<ModuleMetadata, 'imports'>, Pick<FactoryProvider<MoneyOptions>, 'useFactory' | 'inject'> {}
/** Injectable facade over the same arithmetic and registries used by direct callers. */
export declare class MoneyService {
  private readonly display;
  constructor(options?: MoneyOptions);
  /** @returns The currency precision table in use. */
  get precision(): CurrencyPrecision;
  /** @returns The rounding strategy registry in use. */
  get strategies(): RoundingStrategyRegistry;
  /** @returns The active rounding strategy. */
  get roundingStrategy(): RoundingStrategy;
  /**
   * @param currency The currency code.
   * @returns Its decimal places.
   */
  decimalsFor(currency: CurrencyCode): number;
  /**
   * @param amount The exact amount.
   * @param currency The currency it is expressed in.
   * @returns The value.
   */
  of(amount: DecimalString | number | bigint, currency: CurrencyCode): Money;
  /**
   * @param currency The currency the zero is expressed in.
   * @returns Zero in that currency.
   */
  zero(currency: CurrencyCode): Money;
  /**
   * @param amount The stored amount, or null when the column is null.
   * @param currency The currency it is expressed in.
   * @returns The value.
   */
  fromStorage(amount: DecimalString | number | null | undefined, currency: CurrencyCode): Money;
  /**
   * @param values The values to total.
   * @param currency The currency they are expressed in.
   * @returns The exact sum.
   */
  sum(values: readonly Money[], currency: CurrencyCode): Money;
  /**
   * Splits an amount across weights so that the parts sum back to it.
   *
   * @param amount The whole being split.
   * @param currency The currency it is expressed in.
   * @param weights The shares.
   * @returns One value per weight.
   */
  allocate(amount: DecimalString, currency: CurrencyCode, weights: readonly DecimalString[]): Money[];
  /**
   * @param amount The value to round.
   * @param currency The currency it is expressed in.
   * @param mode How a value that is not exact at the currency's scale is resolved.
   * @returns The value at the currency's scale.
   */
  round(amount: DecimalString, currency: CurrencyCode, mode?: RoundingMode): Money;
  /**
   * @param left One value.
   * @param right Another value.
   * @returns -1, 0 or 1.
   */
  compare(left: DecimalString, right: DecimalString, currency: CurrencyCode): -1 | 0 | 1;
  /**
   * @param value The value to render.
   * @param options How to render it.
   * @returns The rendered value.
   */
  format(value: Money, options?: IMoneyDisplayOptions): string;
  /**
   * Registers a rounding strategy an installation supplies.
   *
   * @param strategy The strategy to register. Registering an existing key replaces it.
   */
  registerRoundingStrategy(strategy: RoundingStrategy): void;
  /**
   * Selects the active rounding strategy.
   *
   * @param key The key to activate.
   * @throws Error when nothing is registered under the key.
   */
  useRoundingStrategy(key: string): void;
  /**
   * Registers or overrides a currency's decimal places.
   *
   * @param currency The currency code.
   * @param decimals Its decimal places.
   */
  registerCurrencyPrecision(currency: CurrencyCode, decimals: number): void;
}
/** Import once per application. Direct imports preserve the zero-configuration service. */
export declare class MoneyModule {
  static forRoot(options?: MoneyOptions): DynamicModule;
  static forRootAsync(options: AsyncMoneyOptions): DynamicModule;
}
```
