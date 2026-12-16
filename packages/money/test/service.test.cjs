// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD


const { MoneyService, MoneyModule, moneyManifest } = require('../dist/index.cjs');
const { buildModuleRegistry } = require('@ever-co/nestjs-module');
const {
  Money, MoneySymbolPosition, RoundingMode, DEFAULT_ROUNDING_STRATEGY_KEY,
  roundingStrategies, currencyPrecision,
} = require('@ever-co/money');

afterEach(() => roundingStrategies.use(DEFAULT_ROUNDING_STRATEGY_KEY));

test('shares the installation strategy with direct callers and rejects missing keys', () => {
  const service = new MoneyService();
  expect(service.strategies).toBe(roundingStrategies);
  expect(service.roundingStrategy.key).toBe(DEFAULT_ROUNDING_STRATEGY_KEY);
  expect(service.round('1.005', 'USD').amount).toBe('1.01');
  const fixed = {
    key: 'spec-fixed', round: () => '7.77',
    allocate: (amount, weights) => weights.map(() => amount),
    roundToIncrement: amount => ({ rounded: amount, difference: '0' }),
  };
  service.registerRoundingStrategy(fixed);
  service.useRoundingStrategy(fixed.key);
  expect(service.roundingStrategy).toBe(fixed);
  expect(service.round('1.005', 'USD').amount).toBe('7.77');
  expect(Money.of('1.005', 'USD').round().amount).toBe('7.77');
  expect(() => service.useRoundingStrategy('missing')).toThrow(/^MONEY_UNKNOWN_ROUNDING_STRATEGY/);
  expect(service.roundingStrategy).toBe(fixed);
});

test('registration affects future values and preserves previously captured precision', () => {
  const service = new MoneyService();
  expect(service.precision).toBe(currencyPrecision);
  expect(service.decimalsFor('JPY')).toBe(0);
  expect(service.decimalsFor('USD')).toBe(2);
  const old = service.of('1', 'XAU');
  const before = old.decimals;
  service.registerCurrencyPrecision('XAU', 6);
  expect(old.decimals).toBe(before);
  expect(Money.of('1.000001', 'XAU').decimals).toBe(6);
  expect(service.precision.toCurrencyScale('1.0000005', 'XAU')).toBe('1.000001');
  expect(() => service.registerCurrencyPrecision('XAU', 13)).toThrow(/^MONEY_INVALID_CURRENCY_DECIMALS/);
  expect(service.decimalsFor('XAU')).toBe(6);
});

test('preserves exact storage, sum, comparison and allocation contracts', () => {
  const service = new MoneyService();
  expect(service.zero('USD').amount).toBe('0');
  for (const empty of [null, undefined]) expect(service.fromStorage(empty, 'USD').amount).toBe('0');
  expect(service.fromStorage('12.345678', 'USD').amount).toBe('12.345678');
  expect(service.of(12n, 'USD').amount).toBe('12');
  expect(service.sum([service.of('0.1', 'USD'), service.of('0.2', 'USD')], 'USD').amount).toBe('0.3');
  const parts = service.allocate('10', 'USD', ['19.99', '29.99', '49.99']);
  expect(parts.map(part => part.amount)).toEqual(['2.00', '3.00', '5.00']);
  expect(service.sum(parts, 'USD').compare(Money.of('10', 'USD'))).toBe(0);
  expect(service.compare('10', '9.999999', 'USD')).toBe(1);
  expect(() => service.sum([service.zero('EUR')], 'USD')).toThrow();
});

test('honors explicit rounding modes and propagates strict failures', () => {
  const service = new MoneyService();
  expect(service.round('1.005', 'USD', RoundingMode.HALF_UP).amount).toBe('1.01');
  expect(service.round('1.005', 'USD', RoundingMode.HALF_EVEN).amount).toBe('1');
  expect(() => service.round('1.005', 'USD', RoundingMode.NONE)).toThrow(/^ROUNDING_REQUIRED/);
});

test('isolates host display defaults, takes a snapshot and lets callers override them', () => {
  const display = { withSymbol: true, symbol: '$' };
  const host = new MoneyService({ display });
  display.symbol = 'x';
  const amount = host.of('1234.5', 'USD');
  expect(host.format(amount)).toBe('$ 1,234.50');
  expect(host.format(amount, { grouping: false, symbolPosition: MoneySymbolPosition.SUFFIX })).toBe('1234.50 $');
  expect(new MoneyService().format(amount)).toBe(amount.toDisplayString());
  expect(host.format(amount, { withSymbol: false })).toBe('1,234.50');
});

test('registers a money capability without migrations, tables or public routes', () => {
  expect(buildModuleRegistry([moneyManifest]).modules[0]).toEqual({
    namespace: 'money', entities: [], migrations: [], features: [], permissions: [], requires: [], schema: '',
  });
  expect(MoneyModule.forRoot().module).toBe(MoneyModule);
  expect(MoneyModule.forRootAsync({ useFactory: async () => ({}) }).module).toBe(MoneyModule);
});
