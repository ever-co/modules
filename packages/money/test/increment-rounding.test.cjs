// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD


const { MoneyService } = require('../dist/index.cjs');
const { RoundingMode } = require('@ever-co/money');

const WIDE_STEP = '1000000000000';

test('quantises a step wider than the working scale without vanishing the amount', () => {
  const service = new MoneyService();
  const { rounded, difference } = service.of('0.01', 'USD').roundToIncrement(WIDE_STEP, RoundingMode.UP);
  expect(rounded.toStorageString()).toBe('1000000000000.000000');
  expect(service.of('0.01', 'USD').add(difference).amount).toBe(rounded.amount);
  expect(() => service.of('0.01', 'USD').roundToIncrement(WIDE_STEP, RoundingMode.NONE))
    .toThrow(/^ROUNDING_REQUIRED/);
});

test('counts the steps on the exact amount instead of inventing a tie', () => {
  const service = new MoneyService();
  const { rounded, difference } = service.of('1.4999', 'USD').roundToIncrement('1', RoundingMode.HALF_UP);
  expect(rounded.toStorageString()).toBe('1.000000');
  expect(difference.toStorageString()).toBe('-0.499900');
  expect(service.of('1.4999', 'USD').add(difference).amount).toBe(rounded.amount);
  expect(service.of('0.646', 'USD').roundToIncrement('0.1', RoundingMode.HALF_UP).rounded.toStorageString())
    .toBe('0.600000');
});

test('the strategy the service hands out quantises the same four cases', () => {
  const service = new MoneyService();
  const strategy = service.roundingStrategy;
  expect(service.strategies.active).toBe(strategy);
  expect(strategy.roundToIncrement('0.01', WIDE_STEP, 2, RoundingMode.UP))
    .toEqual({ rounded: '1000000000000.00', difference: '999999999999.99' });
  expect(strategy.roundToIncrement('1.4999', '1', 2, RoundingMode.HALF_UP))
    .toEqual({ rounded: '1.00', difference: '-0.4999' });
  expect(strategy.roundToIncrement('0.646', '0.1', 2, RoundingMode.HALF_UP))
    .toEqual({ rounded: '0.60', difference: '-0.046' });
});
