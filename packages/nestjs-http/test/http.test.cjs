// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { BadRequestException, HttpException } = require('@nestjs/common');
const { ApiException, HttpErrorFilter, PageQueryPipe, DtoPipe } = require('../dist/index.cjs');

const pipe = new PageQueryPipe();
const point = { code: 'STOCK_LOW', status: 409, message: 'Stock unavailable' };
class LocalFailure extends Error {
  constructor(code) {
    super('PRIVATE');
    this.code = code;
    this.details = { secret: 'PRIVATE' };
  }
}

function fixture(overrides = {}) {
  const response = {};
  const adapter = { reply: jest.fn(), end: jest.fn(), isHeadersSent: jest.fn(() => false) };
  const host = { getType: () => 'http', switchToHttp: () => ({ getResponse: () => response }) };
  const filter = new HttpErrorFilter({
    adapter, isDomainError: error => error instanceof LocalFailure, rules: [point],
    context: () => ({ traceId: 'host-01', path: '/items/:id' }), ...overrides,
  });
  const result = error => {
    filter.catch(error, host);
    expect(adapter.reply).toHaveBeenCalledTimes(1);
    const [target, body, status] = adapter.reply.mock.calls[0];
    expect(target).toBe(response);
    expect(status).toBe(body.statusCode);
    expect(new Date(body.timestamp).toISOString()).toBe(body.timestamp);
    expect(Object.keys(body).sort()).toEqual(['code', 'error', 'message', 'path', 'statusCode', 'timestamp', 'traceId']);
    expect(JSON.stringify(body)).not.toContain('PRIVATE');
    return body;
  };
  return { adapter, host, filter, response, result };
}

test.each([
  [{}, { number: 1, limit: 20 }],
  [Object.assign(Object.create(null), { number: '1000', limit: '100' }), { number: 1000, limit: 100 }],
  [{ after: 'a-1=', limit: '5' }, { after: 'a-1=', limit: 5 }],
  [{ before: 'a'.repeat(512) }, { before: 'a'.repeat(512), limit: 20 }],
])('parses a bounded page %#', (input, expected) => {
  const result = pipe.transform(input);
  expect(result).toEqual(expected);
  expect(Object.isFrozen(result)).toBe(true);
});

test.each([
  undefined, null, [], 'limit=2', 42, true, { unknown: '1' }, { limit: ['1', '1'] },
  { number: '0' }, { limit: '0' }, { limit: undefined }, { number: '1001' }, { limit: '101' },
  { number: 1 }, { number: '-1' }, { limit: '01' }, { limit: ' 1' }, { limit: '1\n' },
  { limit: '1e1' }, { number: '1.2' }, { limit: '2bad' }, { number: '9'.repeat(4096) },
  { before: '' }, { after: 'a b' }, { after: 'x'.repeat(513) }, { after: 'x', before: 'y' },
  { number: '1', after: 'x' }, { number: '2', before: 'x' }, Object.create({ number: '1' }),
  { [Symbol('limit')]: '1' }, Object.defineProperty({}, 'offset', { value: '1' }),
  JSON.parse('{"__proto__":"bad"}'),
].map(input => [input]))('rejects ambiguous page input %#', input => {
  expect(() => pipe.transform(input)).toThrow(BadRequestException);
});

test('rejects accessor input without evaluating it', () => {
  const access = jest.fn(() => '1');
  expect(() => pipe.transform(Object.defineProperty({}, 'limit', { get: access, enumerable: true })))
    .toThrow(BadRequestException);
  expect(access).not.toHaveBeenCalled();
});

test('snapshots bounds and rejects unsafe offsets', () => {
  const options = { maxLimit: 3, maxPage: 5 };
  const custom = new PageQueryPipe(options);
  options.maxLimit = 200;
  expect(custom.transform({})).toEqual({ number: 1, limit: 3 });
  expect(() => custom.transform({ limit: '4' })).toThrow(BadRequestException);
  for (const bad of [{ maxLimit: 0 }, { defaultLimit: 101 }, { maxPage: 1.5 },
    { maxCursorLength: -1 }, { maxPage: Number.MAX_SAFE_INTEGER }]) {
    expect(() => new PageQueryPipe(bad)).toThrow(RangeError);
  }
});

test.each([
  [new LocalFailure('STOCK_LOW'), 409, 'STOCK_LOW', 'Stock unavailable'],
  [new ApiException(409, 'STOCK_LOW'), 409, 'STOCK_LOW', 'Stock unavailable'],
  [new ApiException(403, 'STOCK_LOW'), 403, 'HTTP_ERROR', 'Forbidden'],
  [new HttpException({ query: 'PRIVATE', message: ['PRIVATE'] }, 400), 400, 'HTTP_ERROR', 'Bad Request'],
  [new HttpException('PRIVATE', 503), 503, 'INTERNAL_ERROR', 'Service Unavailable'],
  [new HttpException('PRIVATE', 200), 500, 'INTERNAL_ERROR', 'Internal Server Error'],
  [new LocalFailure('UNKNOWN'), 500, 'INTERNAL_ERROR', 'Internal Server Error'],
  [Object.assign(new Error('PRIVATE'), { code: 'STOCK_LOW' }), 500, 'INTERNAL_ERROR', 'Internal Server Error'],
  [{ code: 'STOCK_LOW', message: 'PRIVATE' }, 500, 'INTERNAL_ERROR', 'Internal Server Error'],
  [null, 500, 'INTERNAL_ERROR', 'Internal Server Error'],
])('returns only public fields %#', (error, statusCode, code, message) => {
  expect(fixture().result(error)).toMatchObject({ statusCode, code, message, traceId: 'host-01', path: '/items/:id' });
});

test('uses immutable rule snapshots and validates the registry', () => {
  const rule = { ...point };
  const { result } = fixture({ rules: [rule] });
  rule.message = 'PRIVATE';
  expect(result(new LocalFailure(point.code))).toMatchObject({ message: point.message });
  for (const rules of [[point, point], [{ ...point, status: 502 }], [{ ...point, message: '\n' }],
    [{ ...point, code: 'constructor' }], [{ ...point, status: 400.5 }]]) {
    expect(() => fixture({ rules })).toThrow(TypeError);
  }
  expect(() => new ApiException(200, 'OK')).toThrow(TypeError);
  expect(() => new ApiException(400, 'bad')).toThrow(TypeError);
});

test('preserves the original error outside HTTP and never writes twice', () => {
  const { filter, adapter, host, response } = fixture();
  const error = new Error('PRIVATE');
  expect(() => filter.catch(error, { getType: () => 'graphql' })).toThrow(error);
  adapter.isHeadersSent.mockReturnValue(true);
  filter.catch(error, host);
  expect(adapter.reply).not.toHaveBeenCalled();
  expect(adapter.end).toHaveBeenCalledWith(response);
});

test('guard or context failures never leak exception or query text', () => {
  const fail = () => { throw new Error('PRIVATE'); };
  expect(fixture({ context: fail, isDomainError: fail }).result(new LocalFailure(point.code)))
    .toMatchObject({ statusCode: 500, traceId: '', path: '' });
  expect(fixture({ context: () => ({ path: '/items?token=PRIVATE', traceId: 'PRIVATE\n' }) })
    .result(new LocalFailure(point.code))).toMatchObject({ statusCode: 409, traceId: '', path: '' });
});

test('DTO decoders return a narrowed value and never expose validation details', async () => {
  const decoder = new DtoPipe(async value => value === 'ok'
    ? { ok: true, value: { accepted: true } }
    : { ok: false, details: 'PRIVATE' });
  expect(await decoder.transform('ok')).toEqual({ accepted: true });
  await expect(decoder.transform('bad')).rejects.toThrow('Invalid request');
  await expect(new DtoPipe(() => ({ ok: true })).transform({})).rejects.toThrow(TypeError);
  const failure = new Error('infrastructure failure');
  await expect(new DtoPipe(() => { throw failure; }).transform({})).rejects.toBe(failure);
});
