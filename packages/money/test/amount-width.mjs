// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

/**
 * The amount-width contract, measured through the kit this repository publishes.
 *
 * `crates/money/tests/amount-width.rs` in ever-co/primitives measures it on the Rust side: a value
 * that fits the amount contract fits and rounds, a wider one is refused with the code that names the
 * input, and the ceiling is refused at a scale the money layer does not carry. Nothing in this
 * repository measured the same thing, so a JS consumer of `@ever-co/money-nestjs` had only the
 * primitive's own suite to lean on.
 *
 * The contract is fourteen integer places and twelve fractional ones, read here from the kit itself as
 * `Money.MAX_INTEGER_DIGITS` and `Money.WORKING_SCALE`, so every input is derived from the contract
 * rather than written out: widening either constant widens this test with it. Sixty-place inputs are
 * measured too, because the width people assume when they say "arbitrary precision" is not this one.
 *
 * Run: `node packages/money/test/amount-width.mjs`, after `pnpm build` — it loads the built kit
 * through the ESM entry point, the file `import '@ever-co/money-nestjs'` resolves to. It exits non-zero
 * on the first failed check.
 *
 * The last group measures the value an operation *produced*, which is what the Rust test is about.
 * `packages/money` pins `@ever-co/money` 0.1.1, and 0.1.1 answers those operations with the over-wide
 * value instead of refusing it; 0.1.2, already recorded in tools/release-registry.json, refuses with
 * `MONEY_AMOUNT_OVERFLOW`. Each case therefore asserts what the pinned version really answers — a pin,
 * printed as a gap with the code it should answer — and asserts the refusal as soon as the kit pins a
 * version that performs it, so a pin cannot quietly survive the bump.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Money, RoundingMode } from '@ever-co/money';
import { MoneyService } from '../dist/index.js';

const require = createRequire(import.meta.url);
const PINNED_MONEY_VERSION = require('../package.json').dependencies['@ever-co/money'];

const MAX_INTEGER_DIGITS = Money.MAX_INTEGER_DIGITS;
const WORKING_SCALE = Money.WORKING_SCALE;

/** The widest value the amount contract accepts. */
const CEILING = '9'.repeat(MAX_INTEGER_DIGITS);
/** One integer place past it: typable by a consumer, not holdable by a money column. */
const WIDER = `1${'0'.repeat(MAX_INTEGER_DIGITS)}`;
const ONE_PLACE_BELOW = '9'.repeat(MAX_INTEGER_DIGITS - 1);
/** A value whose rounding to the currency's own scale needs one more integer place than the ceiling. */
const AT_CARRY = `${CEILING}.5`;
/** Ten to the sixty-first power, the width a caller reaches when they assume no width at all. */
const POWER_61 = `1${'0'.repeat(61)}`;
/** A currency the precision table keeps at zero decimal places, so the rounding carry is reachable
 *  without registering anything: no case below mutates a process-level registry. */
const ZERO_SCALE_CURRENCY = 'JPY';

const checks = [];
const gaps = [];
const check = (name, run) => checks.push({ name, run });

/** @param value A Money, a list of them, or a plain value. @returns Their amounts, joined. */
function amountsOf(value) {
  if (Array.isArray(value)) return value.map(part => part.amount).join('|');
  return value && value.amount !== undefined ? value.amount : String(value);
}

/**
 * @param run The call that must be refused.
 * @returns The refusal.
 * @throws AssertionError when the call answered instead of refusing.
 */
function refusalOf(run) {
  try {
    const value = run();
    return assert.fail(`expected a refusal, answered ${amountsOf(value)}`);
  } catch (error) {
    if (error instanceof assert.AssertionError) throw error;
    return error;
  }
}

/**
 * Asserts the refusal a consumer must see: the code that names the input or the overflow, a message
 * starting with that code, and no details a host would have to invent a protocol for.
 */
function refused(name, code, run) {
  check(name, () => {
    const error = refusalOf(run);
    assert.equal(error.code, code, `${name}: refused with ${error.code}`);
    assert.match(String(error.message), new RegExp(`^${code}:`));
    assert.deepEqual(error.details, {}, `${code} must carry an empty details object`);
  });
}

/*
|--------------------------------------------------------------------------
| A value inside the contract is accepted, and rounding it may change nothing
|--------------------------------------------------------------------------
*/

check(`the ${MAX_INTEGER_DIGITS}-integer-place ceiling is accepted and rounds`, () => {
  const ceiling = Money.of(CEILING, 'USD');
  assert.equal(ceiling.amount, CEILING);
  assert.equal(new MoneyService().of(CEILING, 'USD').amount, CEILING);
  assert.equal(new MoneyService().fromStorage(CEILING, 'USD').amount, CEILING);

  // At its own currency scale a ceiling value is exact: every mode answers it unchanged.
  for (const mode of [RoundingMode.HALF_UP, RoundingMode.HALF_EVEN, RoundingMode.UP, RoundingMode.DOWN]) {
    assert.equal(ceiling.round(mode).amount, CEILING);
  }
  assert.equal(new MoneyService().round(CEILING, 'USD').amount, CEILING);
  assert.equal(new MoneyService().round(CEILING, 'USD', RoundingMode.NONE).amount, CEILING);
});

check('one place below the ceiling: arithmetic and allocation stay exact', () => {
  const below = Money.of(ONE_PLACE_BELOW, 'USD');
  const oneAboveBelow = `1${'0'.repeat(MAX_INTEGER_DIGITS - 1)}`;
  assert.equal(below.add(Money.of('1', 'USD')).amount, oneAboveBelow);
  assert.equal(below.negate().add(Money.of('-1', 'USD')).amount, `-${oneAboveBelow}`);

  // The Rust test's allocation case: the parts still total the value one place above what they split.
  const parts = Money.of(`${ONE_PLACE_BELOW}.5`, ZERO_SCALE_CURRENCY).allocate(['1', '1']);
  assert.deepEqual(parts.map(part => part.amount), [
    `5${'0'.repeat(MAX_INTEGER_DIGITS - 2)}`, `5${'0'.repeat(MAX_INTEGER_DIGITS - 2)}`,
  ]);
  assert.equal(Money.sum(parts, ZERO_SCALE_CURRENCY).amount, oneAboveBelow);
});

/*
|--------------------------------------------------------------------------
| A value wider than the contract is refused by the code that names the input
|--------------------------------------------------------------------------
*/

refused(`a value one integer place wider than the ceiling (${WIDER}) is refused`, 'MONEY_NOT_DECIMAL_STRING', () => Money.of(WIDER, 'USD'));
refused('10^61 is refused', 'MONEY_NOT_DECIMAL_STRING', () => Money.of(POWER_61, 'USD'));
refused('10^61 as a bigint is refused', 'MONEY_NOT_DECIMAL_STRING', () => Money.of(10n ** 61n, 'USD'));
refused('10^60 is refused too: the contract is fourteen places, not sixty', 'MONEY_NOT_DECIMAL_STRING', () => Money.of(`1${'0'.repeat(60)}`, 'USD'));
refused('1e21 as a number is refused rather than expanded', 'MONEY_NOT_DECIMAL_STRING', () => Money.of(1e21, 'USD'));
refused('the same width in a zero-scale currency is refused', 'MONEY_NOT_DECIMAL_STRING', () => Money.of(WIDER, ZERO_SCALE_CURRENCY));
refused(`${WORKING_SCALE + 1} fractional places are refused`, 'MONEY_NOT_DECIMAL_STRING', () => Money.of(`1.${'0'.repeat(WORKING_SCALE + 1)}`, 'USD'));
refused('a wide value read from a column is refused', 'MONEY_NOT_DECIMAL_STRING', () => Money.fromStorage(WIDER, 'USD'));

for (const [name, entry] of [
  ['MoneyService.of', service => service.of(WIDER, 'USD')],
  ['MoneyService.fromStorage', service => service.fromStorage(WIDER, 'USD')],
  ['MoneyService.round', service => service.round(WIDER, 'USD')],
  ['MoneyService.allocate', service => service.allocate(WIDER, 'USD', ['1', '1'])],
  ['MoneyService.compare on the left', service => service.compare(WIDER, CEILING, 'USD')],
  ['MoneyService.compare on the right', service => service.compare(CEILING, WIDER, 'USD')],
]) {
  refused(`${name} refuses a wider value`, 'MONEY_NOT_DECIMAL_STRING', () => entry(new MoneyService()));
}

/*
|--------------------------------------------------------------------------
| The ceiling at a scale the money layer does not carry is refused by the scale
|--------------------------------------------------------------------------
*/

check(`the ceiling at ${WORKING_SCALE} places is accepted`, () => {
  assert.equal(Money.of(CEILING, 'USD', WORKING_SCALE).amount, CEILING);
});
refused(`the ceiling at ${WORKING_SCALE + 1} decimal places is refused`, 'MONEY_INVALID_SCALE', () => Money.of(CEILING, 'USD', WORKING_SCALE + 1));
refused('the ceiling at 4096 decimal places is refused', 'MONEY_INVALID_SCALE', () => Money.of(CEILING, 'USD', 4096));
refused(`a currency registered at ${WORKING_SCALE + 1} places is refused`, 'MONEY_INVALID_CURRENCY_DECIMALS', () => new MoneyService().registerCurrencyPrecision('XAU', WORKING_SCALE + 1));

check('an input that breaks width and scale is refused by the scale, then by the width at a legal scale', () => {
  // The order is the primitive's: `Money::with_precision` checks the scale before the decimal string
  // (crates/money/src/money.rs) and `Money.of` resolves the decimals before parsing the amount, so both
  // runtimes name the scale first and the width second. The width refusal is not bypassed by the scale
  // one: the same value at a legal scale is still refused by the code that names the input.
  assert.equal(refusalOf(() => Money.of(WIDER, 'USD', WORKING_SCALE + 1)).code, 'MONEY_INVALID_SCALE');
  assert.equal(refusalOf(() => Money.of(WIDER, ZERO_SCALE_CURRENCY, WORKING_SCALE + 1)).code, 'MONEY_INVALID_SCALE');
  assert.equal(refusalOf(() => Money.of(WIDER, 'USD', WORKING_SCALE)).code, 'MONEY_NOT_DECIMAL_STRING');
  assert.equal(refusalOf(() => Money.of(WIDER, ZERO_SCALE_CURRENCY, 0)).code, 'MONEY_NOT_DECIMAL_STRING');
});

/*
|--------------------------------------------------------------------------
| The width of the value an operation produced
|--------------------------------------------------------------------------
*/

const HALF_OF_CEILING_PLUS_ONE = `5${'0'.repeat(MAX_INTEGER_DIGITS - 1)}`;
const producedWidth = [
  ['Money.add', () => Money.of(CEILING, 'USD').add(Money.of('1', 'USD')), WIDER],
  ['Money.subtract', () => Money.of(CEILING, 'USD').subtract(Money.of('-1', 'USD')), WIDER],
  ['Money.multiply', () => Money.of(CEILING, 'USD').multiply('1000', WORKING_SCALE, RoundingMode.HALF_UP), `${CEILING}000`],
  ['Money.divide', () => Money.of(CEILING, 'USD').divide('0.0001', WORKING_SCALE, RoundingMode.HALF_UP), `${CEILING}0000`],
  ['Money.round at the carry', () => Money.of(AT_CARRY, ZERO_SCALE_CURRENCY).round(RoundingMode.UP), WIDER],
  ['Money.ceil at the carry', () => Money.of(AT_CARRY, ZERO_SCALE_CURRENCY).ceil(), WIDER],
  ['Money.allocate at the carry', () => Money.of(AT_CARRY, ZERO_SCALE_CURRENCY).allocate(['1', '1']), `${HALF_OF_CEILING_PLUS_ONE}|${HALF_OF_CEILING_PLUS_ONE}`],
  ['MoneyService.round at the carry', () => new MoneyService().round(AT_CARRY, ZERO_SCALE_CURRENCY, RoundingMode.UP), WIDER],
  ['MoneyService.ceil at the carry', () => new MoneyService().of(AT_CARRY, ZERO_SCALE_CURRENCY).ceil(), WIDER],
  ['MoneyService.allocate at the carry', () => new MoneyService().allocate(AT_CARRY, ZERO_SCALE_CURRENCY, ['1', '1']), `${HALF_OF_CEILING_PLUS_ONE}|${HALF_OF_CEILING_PLUS_ONE}`],
];

for (const [name, run, answeredByThePinnedVersion] of producedWidth) {
  check(`${name} refuses an over-wide result or is pinned to it`, () => {
    let answer = null;
    let error = null;
    try {
      answer = run();
    } catch (caught) {
      error = caught;
    }

    if (error) {
      assert.equal(error.code, 'MONEY_AMOUNT_OVERFLOW', `${name} refused with ${error.code}, not for the width of its result`);
      assert.match(String(error.message), /^MONEY_AMOUNT_OVERFLOW:/);
      assert.deepEqual(error.details, {}, 'MONEY_AMOUNT_OVERFLOW must carry an empty details object');
      return;
    }

    const answered = amountsOf(answer);
    assert.equal(
      answered,
      answeredByThePinnedVersion,
      `${name} answered ${answered}, which is not the value @ever-co/money ${PINNED_MONEY_VERSION} is known to answer: re-read the contract and assert the refusal here`,
    );
    gaps.push(
      `${name} answered ${answered}, whose total needs ${Math.max(...answered.split('|').map(amount => amount.replace(/^-/, '').length)) + (answered.includes('|') ? 1 : 0)} `
      + `integer places where the contract allows ${MAX_INTEGER_DIGITS}; crates/money (tests/amount-width.rs) and @ever-co/money 0.1.2 answer MONEY_AMOUNT_OVERFLOW`,
    );
  });
}

/*
|--------------------------------------------------------------------------
| Runner
|--------------------------------------------------------------------------
*/

let failed = 0;
for (const { name, run } of checks) {
  try {
    run();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${name}\n     ${String(error.message).split('\n').join('\n     ')}`);
  }
}

console.log(
  `money amount-width: ${checks.length - failed}/${checks.length} checks passed against `
  + `@ever-co/money ${PINNED_MONEY_VERSION}, the version packages/money/package.json pins`,
);

if (gaps.length) {
  console.log(`gap  ${gaps.length} of those checks pinned a value the amount contract refuses:`);
  for (const gap of gaps) console.log(`     ${gap}`);
  console.log(
    '     the gap is this kit\'s pin, not its source: @ever-co/money 0.1.2 is recorded in '
    + 'tools/release-registry.json and performs every refusal listed above.',
  );
}

if (failed) process.exitCode = 1;
