// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { execFileSync } = require('node:child_process');
const { resolve } = require('node:path');
const { CheckFailure, ContentScreener, httpChecker, moderationRequest } = require('../dist/index.cjs');
const { serve, json } = require('./server.cjs');

const text = { kind: 'text', text: 'hello' };
const image = { kind: 'image', bytes: Uint8Array.of(1), mediaType: 'image/png' };
const forever = () => new Promise(() => undefined);

function checker(name, check, kinds = ['text']) {
  return { name, kinds, check };
}

function screenerFor(checkers, options = {}) {
  const failures = [];
  const screener = new ContentScreener({
    checkers,
    decide: (readings) => ({ readings }),
    budgetMs: 100,
    onFailure: (failure) => failures.push(failure),
    ...options,
  });
  return { screener, failures };
}

afterEach(() => jest.useRealTimers());

test('asks every checker at the same time and keeps their order', async () => {
  const release = Promise.withResolvers();
  const first = checker('first', async () => {
    await release.promise;
    return ['one'];
  });
  const second = checker('second', async () => {
    release.resolve();
    return ['two'];
  });
  const { screener, failures } = screenerFor([first, second]);
  expect(await screener.screen(text)).toEqual({ readings: [['one'], ['two']] });
  expect(failures).toEqual([]);
});

test('asks only the checkers that take this kind of content', async () => {
  const forText = jest.fn(async () => 'text');
  const forImage = jest.fn(async () => 'image');
  const { screener, failures } = screenerFor([checker('a', forText), checker('b', forImage, ['image'])]);
  expect(await screener.screen(image)).toEqual({ readings: ['image'] });
  expect(forText).not.toHaveBeenCalled();
  expect(forImage).toHaveBeenCalledWith(image, expect.any(AbortSignal));
  expect(failures).toEqual([]);
});

test('lets the host decide without a reading when no checker takes the content', async () => {
  const { screener, failures } = screenerFor([checker('a', async () => 'text')]);
  expect(await screener.screen(image)).toEqual({ readings: [] });
  expect(failures).toEqual([]);
});

test.each([
  ['throws at once', () => { throw new Error('broken'); }, 'failed'],
  ['rejects', async () => { throw new Error('broken'); }, 'failed'],
  ['names its failure', async () => { throw new CheckFailure('refused'); }, 'refused'],
  ['never settles', forever, 'timeout'],
  ['answers after the budget', () => new Promise((done) => { setTimeout(done, 300, 'late'); }), 'timeout'],
  ['gives up on the signal', (_content, signal) => new Promise((_done, fail) => {
    signal.addEventListener('abort', () => fail(signal.reason));
  }), 'timeout'],
])('leaves out a checker that %s', async (_name, check, reason) => {
  const { screener, failures } = screenerFor([checker('broken', check), checker('good', async () => 'fine')]);
  expect(await screener.screen(text)).toEqual({ readings: ['fine'] });
  expect(failures).toEqual([{ checker: 'broken', reason }]);
});

test('lets the host decide without a reading when every checker failed', async () => {
  const { screener, failures } = screenerFor([
    checker('a', async () => { throw new Error('broken'); }),
    checker('b', forever),
  ]);
  expect(await screener.screen(text)).toEqual({ readings: [] });
  expect(failures).toEqual([{ checker: 'a', reason: 'failed' }, { checker: 'b', reason: 'timeout' }]);
});

test('keeps the reading of one endpoint when the other one hangs', async () => {
  const good = await serve(json({ score: 1 }));
  const hanging = await serve(() => undefined);
  const endpoint = (name, url) => httpChecker({
    name, url, kinds: ['text'], request: moderationRequest('a-model'), read: (answer) => answer,
  });
  try {
    const checkers = [endpoint('hanging', hanging.url), endpoint('good', good.url)];
    const { screener, failures } = screenerFor(checkers, { budgetMs: 2000 });
    expect(await screener.screen(text)).toEqual({ readings: [{ score: 1 }] });
    expect(failures).toEqual([{ checker: 'hanging', reason: 'timeout' }]);
  } finally {
    await Promise.all([good.close(), hanging.close()]);
  }
}, 30_000);

test('waits for ten seconds by default, then aborts the signal', async () => {
  jest.useFakeTimers();
  const check = jest.fn(forever);
  const { screener } = screenerFor([checker('slow', check)], { budgetMs: undefined });
  const settled = jest.fn();
  const screening = screener.screen(text).then(settled);
  const [, signal] = check.mock.calls[0];
  await jest.advanceTimersByTimeAsync(9_999);
  expect(signal.aborted).toBe(false);
  expect(settled).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1);
  await screening;
  expect(signal.aborted).toBe(true);
  expect(settled).toHaveBeenCalledWith({ readings: [] });
});

test('leaves no timer behind once every checker answered', async () => {
  jest.useFakeTimers();
  const { screener } = screenerFor([checker('a', async () => 'fine')]);
  await screener.screen(text);
  expect(jest.getTimerCount()).toBe(0);
});

test('passes on what the decision throws', async () => {
  const mistake = new Error('no policy');
  const { screener } = screenerFor([checker('a', async () => 'fine')], { decide: () => { throw mistake; } });
  await expect(screener.screen(text)).rejects.toBe(mistake);
});

test.each([
  ['throws', () => { throw new Error('log is full'); }],
  ['rejects', async () => { throw new Error('log is full'); }],
  ['never settles', forever],
])('decides even when the failure report %s', async (_name, onFailure) => {
  const broken = checker('broken', async () => { throw new Error('broken'); });
  const { screener } = screenerFor([broken, checker('good', async () => 'fine')], { onFailure });
  expect(await screener.screen(text)).toEqual({ readings: ['fine'] });
});

test('a checker that rejects after the budget does not bring the process down', () => {
  const script = `
    const { ContentScreener } = require(process.argv[1]);
    const check = () => new Promise((_done, fail) => setTimeout(fail, 100, new Error('late')));
    const onFailure = async () => { throw new Error('log is full'); };
    const options = { checkers: [{ name: 'late', kinds: ['text'], check }], budgetMs: 20, onFailure };
    const screener = new ContentScreener({ ...options, decide: (readings) => readings.length });
    screener.screen({ kind: 'text', text: 'hello' }).then(console.log);
  `;
  const entry = resolve(__dirname, '../dist/index.cjs');
  expect(execFileSync(process.execPath, ['-e', script, entry], { encoding: 'utf8' }).trim()).toBe('0');
});

test.each([0, -1, 1.5, NaN, Infinity, 2 ** 31, '100'])('refuses the time budget %s', (budgetMs) => {
  expect(() => screenerFor([], { budgetMs })).toThrow(RangeError);
});

test('refuses to be set up without a decision and keeps its own list of checkers', async () => {
  expect(() => screenerFor([], { decide: undefined })).toThrow(TypeError);
  const checkers = [checker('a', async () => 'fine')];
  const { screener } = screenerFor(checkers);
  checkers.pop();
  expect(await screener.screen(text)).toEqual({ readings: ['fine'] });
});
