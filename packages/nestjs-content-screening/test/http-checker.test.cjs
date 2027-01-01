// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { once } = require('node:events');
const {
  chatRequest, httpChecker, moderationRequest, rawImageRequest, readChatAnswer,
} = require('../dist/index.cjs');
const { serve, json, failureOf } = require('./server.cjs');

const text = { kind: 'text', text: 'PRIVATE text' };
const image = { kind: 'image', bytes: Uint8Array.of(137, 80, 78, 71, 0, 255), mediaType: 'image/png' };
const never = new AbortController().signal;
const servers = [];

async function endpoint(answer) {
  const server = await serve(answer);
  servers.push(server);
  return server;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

function checkerFor(url, options = {}) {
  return httpChecker({
    name: 'endpoint',
    kinds: ['text', 'image'],
    url: url + '/check?key=PRIVATE',
    headers: { authorization: 'Bearer PRIVATE' },
    request: moderationRequest('a-model'),
    read: (answer, kind) => ({ answer, kind }),
    ...options,
  });
}

test('posts a text to a moderation endpoint and reads its answer', async () => {
  const { url, received } = await endpoint(json({ results: [1] }));
  const reading = await checkerFor(url).check(text, never);
  expect(reading).toEqual({ answer: { results: [1] }, kind: 'text' });
  expect(received).toHaveLength(1);
  const [{ method, url: path, headers, body }] = received;
  expect(method).toBe('POST');
  expect(path).toBe('/check?key=PRIVATE');
  expect(headers).toMatchObject({
    accept: 'application/json', authorization: 'Bearer PRIVATE', 'content-type': 'application/json',
  });
  expect(body.toString()).toBe('{"model":"a-model","input":[{"type":"text","text":"PRIVATE text"}]}');
});

test('posts an image to a moderation endpoint as a data URI', async () => {
  const { url, received } = await endpoint(json({}));
  expect(await checkerFor(url).check(image, never)).toEqual({ answer: {}, kind: 'image' });
  expect(JSON.parse(received[0].body)).toEqual({
    model: 'a-model',
    input: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORwD/' } }],
  });
});

test('posts an image to a chat model and reads the object it answered with', async () => {
  const schema = { type: 'object' };
  const { url, received } = await endpoint(json({
    choices: [{ finish_reason: 'stop', message: { content: '{"level":"none"}' } }],
  }));
  const checker = checkerFor(url, {
    request: chatRequest({
      model: 'a-model', instructions: 'Judge it.', schemaName: 'judgement', schema, extra: { provider: { sort: 'price' } },
    }),
    read: (answer) => readChatAnswer(answer),
  });
  expect(await checker.check(image, never)).toEqual({ level: 'none' });
  expect(JSON.parse(received[0].body)).toEqual({
    provider: { sort: 'price' },
    model: 'a-model',
    messages: [
      { role: 'system', content: 'Judge it.' },
      { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORwD/' } }] },
    ],
    response_format: { type: 'json_schema', json_schema: { name: 'judgement', strict: true, schema } },
    temperature: 0,
  });
});

test('posts the bytes of an image with their own content type', async () => {
  const { url, received } = await endpoint(json([{ label: 'safe', score: 1 }]));
  const reading = await checkerFor(url, { request: rawImageRequest }).check(image, never);
  expect(reading.answer).toEqual([{ label: 'safe', score: 1 }]);
  expect(received[0].headers['content-type']).toBe('image/png');
  expect([...received[0].body]).toEqual([...image.bytes]);
});

test('computes the headers for every check and not before', async () => {
  const { url, received } = await endpoint(json({}));
  let calls = 0;
  const headers = async () => {
    calls += 1;
    return { authorization: 'Bearer ' + calls };
  };
  const checker = checkerFor(url, { headers });
  expect(calls).toBe(0);
  await checker.check(text, never);
  await checker.check(text, never);
  expect(received.map((request) => request.headers.authorization)).toEqual(['Bearer 1', 'Bearer 2']);
});

test.each([
  ['throws', () => { throw new Error('PRIVATE'); }],
  ['rejects', async () => { throw new Error('PRIVATE'); }],
  ['gives a value no header can hold', () => ({ authorization: 'Bearer PRI\nPRIVATE' })],
])('sends nothing when the headers function %s', async (_name, headers) => {
  const { url, received } = await endpoint(json({}));
  expect(await failureOf(checkerFor(url, { headers }).check(text, never))).toBe('failed');
  expect(received).toEqual([]);
});

test('sends nothing when the request cannot be built', async () => {
  const { url, received } = await endpoint(json({}));
  const checker = checkerFor(url, { request: rawImageRequest });
  expect(await failureOf(checker.check(text, never))).toBe('failed');
  expect(received).toEqual([]);
});

test.each([400, 401, 404, 429, 500, 503])('status %i is a refusal whatever its body says', async (status) => {
  const read = jest.fn();
  const { url } = await endpoint(json({ error: 'PRIVATE' }, status));
  expect(await failureOf(checkerFor(url, { read }).check(text, never))).toBe('refused');
  expect(read).not.toHaveBeenCalled();
});

test.each([301, 302, 303, 307, 308])('a redirect with status %i is not followed', async (status) => {
  const target = await endpoint(json({}));
  const { url } = await endpoint((response) => response.writeHead(status, { location: target.url }).end());
  expect(await failureOf(checkerFor(url).check(text, never))).toBe('refused');
  expect(target.received).toEqual([]);
});

test.each([
  ['broken JSON', '{"PRIVATE":'],
  ['no body', ''],
  ['bytes that are no text', Buffer.from([34, 255, 34])],
])('an answer with %s is unreadable', async (_name, body) => {
  const { url } = await endpoint((response) => response.end(body));
  expect(await failureOf(checkerFor(url).check(text, never))).toBe('unreadable');
});

test('an answer that the host cannot read is unreadable', async () => {
  const { url } = await endpoint(json({ PRIVATE: true }));
  const read = (answer) => { throw new Error(JSON.stringify(answer)); };
  expect(await failureOf(checkerFor(url, { read }).check(text, never))).toBe('unreadable');
});

test('stops reading an answer that goes on past the limit', async () => {
  let closed;
  const { url } = await endpoint((response) => {
    closed = once(response, 'close');
    const write = () => {
      if (!response.destroyed) response.write(' '.repeat(1024), () => setImmediate(write));
    };
    write();
  });
  expect(await failureOf(checkerFor(url, { maxBytes: 4096 }).check(text, never))).toBe('unreadable');
  await closed;
});

test('reads an answer of exactly the limit and refuses one byte more', async () => {
  const { url } = await endpoint((response) => response.end('"12345678"'));
  expect((await checkerFor(url, { maxBytes: 10 }).check(text, never)).answer).toBe('12345678');
  expect(await failureOf(checkerFor(url, { maxBytes: 9 }).check(text, never))).toBe('unreadable');
});

test.each([
  ['never answers', () => undefined],
  ['stops in the middle of its answer', (response) => response.write('{"half":')],
])('gives up on an endpoint that %s when the signal aborts', async (_name, answer) => {
  let closed;
  const { url } = await endpoint((response) => {
    closed = once(response, 'close');
    answer(response);
  });
  expect(await failureOf(checkerFor(url).check(text, AbortSignal.timeout(200)))).toBe('timeout');
  await closed;
});

test('sends nothing once the signal has aborted', async () => {
  const send = jest.fn();
  const headers = jest.fn(() => ({}));
  const controller = new AbortController();
  const late = async () => {
    controller.abort(new Error('PRIVATE'));
    return {};
  };
  const aborted = checkerFor('https://checker.example.com', { fetch: send, headers });
  expect(await failureOf(aborted.check(text, AbortSignal.abort()))).toBe('timeout');
  expect(headers).not.toHaveBeenCalled();
  const abortedLate = checkerFor('https://checker.example.com', { fetch: send, headers: late });
  expect(await failureOf(abortedLate.check(text, controller.signal))).toBe('timeout');
  expect(send).not.toHaveBeenCalled();
});

test('an endpoint that is down or hangs up is unreachable', async () => {
  const down = await serve(json({}));
  await down.close();
  expect(await failureOf(checkerFor(down.url).check(text, never))).toBe('unreachable');
  const { url } = await endpoint((response) => {
    response.write('{"half":', () => response.destroy());
  });
  expect(await failureOf(checkerFor(url).check(text, never))).toBe('unreachable');
});

test('sends through the fetch of the host', async () => {
  const send = jest.fn(async () => Response.json({ ok: true }));
  const checker = checkerFor('https://checker.example.com', { fetch: send });
  expect((await checker.check(text, never)).answer).toEqual({ ok: true });
  expect(send).toHaveBeenCalledTimes(1);
  const [url, init] = send.mock.calls[0];
  expect(url).toBe('https://checker.example.com/check?key=PRIVATE');
  expect(init).toMatchObject({ method: 'POST', redirect: 'manual', signal: never });
});

test.each([
  'http://checker.example.com', 'http://localhost.example.com', 'http://127.0.0.1.example.com', 'http://10.0.0.1',
  'ftp://127.0.0.1', 'file:///etc/hosts', 'https://PRIVATE:PRIVATE@checker.example.com', 'PRIVATE', '',
])('refuses to be set up with the address %s', (url) => {
  let failure;
  try {
    checkerFor('', { url });
  } catch (error) {
    failure = error;
  }
  expect(failure).toBeInstanceOf(TypeError);
  expect(Object.values(failure)).toEqual([]);
  expect(failure.message).not.toContain('PRIVATE');
});

test.each(['https://checker.example.com', 'http://localhost:8080', 'http://127.0.0.1:8080', 'http://[::1]:8080'])(
  'accepts the address %s', (url) => {
    expect(checkerFor(url)).toMatchObject({ name: 'endpoint', kinds: ['text', 'image'] });
  },
);

test.each([0, -1, 1.5, NaN, Infinity])('refuses the answer limit %s', (maxBytes) => {
  expect(() => checkerFor('https://checker.example.com', { maxBytes })).toThrow(RangeError);
});
