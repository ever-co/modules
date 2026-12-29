// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
const { AppError, createApp, withApp } = require('../dist/index.cjs');
const { createTestApp } = require('../dist/testing.cjs');

const input = { model: 'chat', messages: [{ role: 'user', content: 'Hello' }] };
const models = { object: 'list', data: [{ id: 'chat', object: 'model', owned_by: 'echo' }] };
const reply = {
  id: 'chatcmpl-demo',
  object: 'chat.completion',
  model: 'chat',
  created: 1,
  choices: [{ index: 0, message: { role: 'assistant', content: 'Echo: Hello' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
};

async function fixture() {
  const local = await createTestApp();
  const request = await local.request('/ask', { sub: 'per_reader', roles: ['user'] });
  request.headers.set('Authorization', 'discard');
  request.headers.set('Cookie', 'discard');
  request.headers.set('X-Unrelated', 'discard');
  const service = jest.fn();
  const env = {
    ...local.env,
    EVER: {
      fetch(incoming) {
        return new URL(incoming.url).pathname.startsWith('/.well-known/')
          ? local.env.EVER.fetch(incoming)
          : service(incoming);
      },
    },
  };
  return { app: createApp(env), env, request, service };
}

beforeEach(() => {
  jest.spyOn(globalThis, 'fetch').mockImplementation(() => {
    throw new Error('Public network disabled');
  });
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  jest.restoreAllMocks();
});

test('lists declared classes and creates chat completions using only the verified caller', async () => {
  const { app, env, request, service } = await fixture();
  service.mockResolvedValueOnce(Response.json(models)).mockResolvedValueOnce(Response.json(reply));
  const ai = app.ai(request);
  expect(await ai.models.list()).toEqual(models);
  expect(await ai.chat.completions.create(input)).toEqual(reply);
  const [[list], [chat]] = service.mock.calls;
  expect(list.method).toBe('GET');
  expect(list.url).toBe(env.EVER_GATEWAY_URL + '/v1/ai/models');
  expect(chat.method).toBe('POST');
  expect(chat.url).toBe(env.EVER_GATEWAY_URL + '/v1/ai/chat/completions');
  expect(chat.headers.get('Content-Type')).toBe('application/json');
  expect(await chat.json()).toEqual(input);
  for (const outgoing of [list, chat]) {
    expect(outgoing.redirect).toBe('manual');
    expect(outgoing.headers.get('X-Ever-Identity')).toBe(request.headers.get('X-Ever-Identity'));
    for (const field of ['Cookie', 'Authorization', 'X-Unrelated'])
      expect(outgoing.headers.has(field)).toBe(false);
  }
});

test('a concurrent header edit cannot replace the signed identity sent to the model', async () => {
  const { app, request, service } = await fixture();
  const original = request.headers.get('X-Ever-Identity');
  service.mockResolvedValueOnce(Response.json(models));
  const pending = app.ai(request).models.list();
  request.headers.set('X-Ever-Identity', 'replacement');
  await pending;
  expect(service.mock.calls[0][0].headers.get('X-Ever-Identity')).toBe(original);
});

test('caller cancellation reaches the private binding', async () => {
  const { app, request, service } = await fixture();
  const controller = new AbortController();
  const incoming = new Request(request, { signal: controller.signal });
  service.mockResolvedValueOnce(Response.json(models));
  await app.ai(incoming).models.list();
  const outgoing = service.mock.calls[0][0];
  expect(outgoing.signal.aborted).toBe(false);
  controller.abort();
  expect(outgoing.signal.aborted).toBe(true);
});

test('an unserializable input fails before a model request', async () => {
  const { app, request, service } = await fixture();
  const cycle = { ...input };
  cycle.messages = [cycle];
  await expect(app.ai(request).chat.completions.create(cycle)).rejects.toMatchObject({
    code: 'invalid_request',
  });
  expect(service).not.toHaveBeenCalled();
});

test('tool calls are returned as data for the caller to handle', async () => {
  const { app, request, service } = await fixture();
  const tools = [{ type: 'function', function: { name: 'lookup' } }];
  const call = { type: 'function', id: 'call_demo', function: { name: 'lookup', arguments: '{}' } };
  const message = { role: 'assistant', tool_calls: [call], content: null };
  service.mockResolvedValueOnce(
    Response.json({ ...reply, choices: [{ index: 0, message, finish_reason: 'tool_calls' }] }),
  );
  const result = await app.ai(request).chat.completions.create({ ...input, tools });
  expect(result.choices[0].message).toEqual(message);
  expect((await service.mock.calls[0][0].json()).tools).toEqual(tools);
  expect(service).toHaveBeenCalledTimes(1);
});

test('SSE is returned before the stream ends and downstream cancellation reaches the binding', async () => {
  const { app, request, service } = await fixture();
  const cancel = jest.fn();
  const chunk = new TextEncoder().encode('data: {"choices":[]}\n\n');
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(chunk);
    },
    cancel,
  });
  service.mockResolvedValueOnce(
    new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Set-Cookie': 'discard',
        'X-Ever-Request-Id': 'req_stream',
        'X-Unrelated': 'discard',
      },
    }),
  );
  const response = await app.ai(request).chat.completions.create({ ...input, stream: true });
  expect(response.headers.get('Content-Type')).toContain('text/event-stream');
  expect(response.headers.get('X-Ever-Request-Id')).toBe('req_stream');
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(response.headers.has('Set-Cookie')).toBe(false);
  expect(response.headers.has('X-Unrelated')).toBe(false);
  const reader = response.body.getReader();
  expect((await reader.read()).value).toEqual(chunk);
  await reader.cancel();
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(service).toHaveBeenCalledTimes(1);
});

test('a stream transport fault never starts a second request', async () => {
  const { app, request, service } = await fixture();
  const stream = new ReadableStream({
    pull(c) {
      c.error(new Error('interrupted'));
    },
  });
  service.mockResolvedValueOnce(
    new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }),
  );
  const response = await app.ai(request).chat.completions.create({ ...input, stream: true });
  await expect(response.text()).rejects.toThrow();
  expect(service).toHaveBeenCalledTimes(1);
});

test.each([
  [400, 'invalid_request'],
  [402, 'limit_reached'],
  [403, 'not_granted'],
  [403, 'approval_needed'],
  [502, 'provider_error'],
  [503, 'not_configured'],
  [429, 'rate_limited'],
])('returns a safe %i %s without provider detail', async (status, code) => {
  const { env, request, service } = await fixture();
  service.mockResolvedValueOnce(
    Response.json(
      {
        error: {
          code,
          message: 'do-not-copy',
          help: 'do-not-copy',
          fixUrl: 'https://other.example.test/',
        },
      },
      { status, headers: { 'X-Ever-Request-Id': 'req_service' } },
    ),
  );
  const wrapped = withApp(async (req, { app }) =>
    app.ai(req).chat.completions.create({ ...input, stream: true }),
  );
  const result = await wrapped(request, env);
  expect(result.status).toBe(status);
  expect(result.headers.get('X-Ever-Request-Id')).toBe('req_service');
  const body = await result.text();
  expect(JSON.parse(body)).toMatchObject({ error: { code, requestId: 'req_service' } });
  expect(body).not.toContain('do-not-copy');
  expect(body).not.toContain('other.example.test');
  expect(service).toHaveBeenCalledTimes(1);
});

test('a missing service, invalid response or redirect never causes a fallback', async () => {
  const { app, request, service } = await fixture();
  const ai = app.ai(request);
  service
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.redirect('https://other.example.test/'))
    .mockResolvedValueOnce(Object.defineProperty(Response.json(models), 'redirected', { value: true }))
    .mockResolvedValueOnce(Response.json({ data: [] }))
    .mockResolvedValueOnce(Response.json({ wrong: true }))
    .mockResolvedValueOnce(Response.json(reply))
    .mockRejectedValueOnce(new Error('private upstream details'));
  await expect(ai.models.list()).rejects.toMatchObject({ code: 'not_configured' });
  for (let i = 0; i < 3; i++) await expect(ai.models.list()).rejects.toBeInstanceOf(AppError);
  await expect(ai.chat.completions.create(input)).rejects.toBeInstanceOf(AppError);
  await expect(ai.chat.completions.create({ ...input, stream: true })).rejects.toBeInstanceOf(AppError);
  await expect(ai.models.list()).rejects.toMatchObject({ code: 'gateway_unavailable' });
  expect(service).toHaveBeenCalledTimes(7);
});

test('checks identity on each call and refuses an expired, absent or invalid identity', async () => {
  const { app, request, service } = await fixture();
  const ai = app.ai(request);
  service.mockResolvedValueOnce(Response.json(models));
  await ai.models.list();
  jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 121_000);
  await expect(ai.models.list()).rejects.toMatchObject({ code: 'sign_in_required' });
  await expect(app.ai(new Request(request.url)).models.list()).rejects.toMatchObject({
    code: 'sign_in_required',
  });
  request.headers.set('X-Ever-Identity', 'invalid');
  await expect(app.ai(request).chat.completions.create(input)).rejects.toMatchObject({
    code: 'sign_in_required',
  });
  expect(service).toHaveBeenCalledTimes(1);
});
