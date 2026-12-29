// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
const { generateKeyPairSync, sign } = require('node:crypto');
const { AppError, createApp, readAppConfig, withApp } = require('../dist/index.cjs');

const issued = 2_000_000_000;
const origin = 'http://apps.localhost:8178';
const home = 'http://notes.localhost:8178';
const encoded = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

function signer(kid) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const key = { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'ES256' };
  return {
    key,
    request(claims = {}) {
      const header = encoded({ typ: 'ever-identity+jwt', alg: 'ES256', kid });
      const body = encoded({
        iss: origin,
        aud: 'app:app_local:local',
        env: 'local',
        kind: 'person',
        sub: 'per_reader',
        roles: ['user', 'reader'],
        wks: 'wks_demo',
        jti: 'sample',
        iat: issued,
        nbf: issued,
        exp: issued + 120,
        ...claims,
      });
      const input = header + '.' + body;
      const signature = sign('sha256', Buffer.from(input), {
        key: privateKey,
        dsaEncoding: 'ieee-p1363',
      });
      return new Request(home, {
        headers: {
          'X-Ever-Identity': input + '.' + signature.toString('base64url'),
          'X-Ever-Request-Id': 'req_sample',
          Cookie: 'dummy',
          Authorization: 'dummy',
        },
      });
    },
  };
}

const current = signer('current');
const next = signer('next');
const reply = (keys, maxAge = 3600) =>
  Response.json({ keys }, { headers: { 'Cache-Control': 'public, max-age=' + maxAge } });

function bindings(changes = {}) {
  return {
    EVER: { fetch: jest.fn(async () => reply([current.key])) },
    EVER_APP_ID: 'app_local',
    EVER_APP_URL: home,
    EVER_GATEWAY_URL: origin,
    EVER_ENVIRONMENT: 'local',
    ...changes,
  };
}

let clock;
beforeEach(() => {
  clock = jest.spyOn(Date, 'now').mockReturnValue(issued * 1000);
  jest.spyOn(globalThis, 'fetch').mockImplementation(() => {
    throw new Error('Public fetch refused');
  });
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  jest.restoreAllMocks();
});

test('the worker reads public keys only through the binding and grants exact roles', async () => {
  const env = bindings();
  const app = createApp(env);
  const request = current.request();
  expect(await app.identity(request)).toMatchObject({ sub: 'per_reader', kind: 'person' });
  expect(await app.requireRole(request, 'reader')).toMatchObject({ roles: ['user', 'reader'] });
  await expect(app.requireRole(request, 'admin')).rejects.toMatchObject({
    code: 'no_access',
    status: 403,
    requestId: 'req_sample',
    retryable: false,
  });
  expect(env.EVER.fetch).toHaveBeenCalledTimes(1);
  const [[lookup]] = env.EVER.fetch.mock.calls;
  expect(lookup.url).toBe(origin + '/.well-known/ever-apps/jwks.json');
  expect(lookup.method).toBe('GET');
  expect(lookup.redirect).toBe('manual');
  expect([...lookup.headers]).toEqual([]);
});

test('a development install uses its own audience without enabling local mode', async () => {
  const env = bindings({ EVER_ENVIRONMENT: 'development' });
  const app = createApp(env);
  expect(app.config.local).toBe(false);
  await expect(app.identity(current.request())).rejects.toMatchObject({ code: 'sign_in_required' });
  const request = current.request({
    aud: 'app:app_local:development',
    env: 'development',
    kind: 'nobody',
    sub: 'nobody',
    roles: [],
  });
  expect((await app.identity(request)).kind).toBe('nobody');
  await expect(app.requireRole(request, 'user')).rejects.toMatchObject({ code: 'no_access' });
});

test('production trusts only the supplied gateway and discloses no bindings', async () => {
  const env = bindings({
    EVER_APP_ID: 'app_notes',
    EVER_ENVIRONMENT: 'production',
    EVER_APP_URL: 'https://notes.example.test/',
    EVER_GATEWAY_URL: 'https://apps.example.test',
    EVER_APP_TOKEN: 'dummy',
  });
  expect(readAppConfig(env)).toEqual({
    appId: 'app_notes',
    appUrl: 'https://notes.example.test',
    gatewayUrl: 'https://apps.example.test',
    environment: 'production',
    local: false,
  });
  const claims = { env: 'production', aud: 'app:app_notes:production', iss: env.EVER_GATEWAY_URL };
  const app = createApp(env);
  await expect(app.identity(current.request(claims))).resolves.toMatchObject(claims);
  await expect(app.identity(current.request({ ...claims, iss: origin }))).rejects.toBeInstanceOf(
    AppError,
  );
  const sameId = signer('current');
  await expect(app.identity(sameId.request(claims))).rejects.toMatchObject({ status: 401 });
  expect(env.EVER.fetch).toHaveBeenCalledTimes(1);
});

test('deployed model calls require both the private binding and the deployment credential', async () => {
  const env = bindings({
    EVER_ENVIRONMENT: 'production',
    EVER_APP_URL: 'https://notes.example.test',
    EVER_GATEWAY_URL: 'https://apps.example.test',
  });
  const claims = { env: 'production', aud: 'app:app_local:production', iss: env.EVER_GATEWAY_URL };
  const request = current.request(claims);
  await expect(createApp(env).ai(request).models.list()).rejects.toMatchObject({
    code: 'not_configured',
  });
  const client = createApp({ ...env, EVER_APP_TOKEN: 'fixture' });
  env.EVER.fetch
    .mockResolvedValueOnce(reply([current.key]))
    .mockResolvedValueOnce(Response.json({ object: 'list', data: [] }));
  await client.ai(request).models.list();
  const outgoing = env.EVER.fetch.mock.calls.at(-1)[0];
  expect(outgoing.headers.get('Authorization')).toBe('Bearer fixture');
  expect(outgoing.headers.get('X-Ever-Identity')).toBe(request.headers.get('X-Ever-Identity'));
  const visitor = current.request({ ...claims, kind: 'nobody', sub: 'nobody', roles: [] });
  await expect(client.ai(visitor).models.list()).rejects.toMatchObject({ code: 'sign_in_required' });
});

test.each([
  { EVER: undefined },
  { EVER: {} },
  { EVER_APP_ID: '' },
  { EVER_APP_ID: 'other:id' },
  { EVER_ENVIRONMENT: '' },
  { EVER_APP_URL: 'bad' },
  { EVER_GATEWAY_URL: 'http://apps.localhost.bad.test' },
  { EVER_GATEWAY_URL: 'https://apps.example.test' },
  { EVER_APP_URL: 'https://notes.example.test' },
  { EVER_GATEWAY_URL: 'http://other@localhost' },
  { EVER_GATEWAY_URL: 'http://localhost/override' },
  { EVER_GATEWAY_URL: 'http://localhost?to=other' },
  { EVER_APP_TOKEN: 'dummy' },
  { EVER_APP_TOKEN: '' },
  { EVER_ENVIRONMENT: 'production' },
  { EVER_SERVICES_URL: 'https://services.example.test' },
])('fails closed at startup %#', (changes) => {
  expect(() => createApp(bindings(changes))).toThrow(AppError);
});

test('one unknown-key retry sees the rotated key, without trusting the old one', async () => {
  const env = bindings();
  env.EVER.fetch
    .mockResolvedValueOnce(reply([current.key]))
    .mockImplementation(async () => reply([next.key]));
  const app = createApp(env);
  await app.identity(current.request());
  await expect(app.identity(next.request())).resolves.toMatchObject({ kind: 'person' });
  expect(env.EVER.fetch).toHaveBeenCalledTimes(2);
  await expect(app.identity(current.request())).rejects.toMatchObject({ status: 401 });
  expect(env.EVER.fetch).toHaveBeenCalledTimes(3);
});

test.each([60, 3600])(
  'respects cache lifetime %i and always refreshes within ten minutes',
  async (maxAge) => {
    const env = bindings();
    env.EVER.fetch.mockResolvedValueOnce(reply([current.key], maxAge));
    const app = createApp(env);
    const request = current.request();
    await app.identity(request);
    const iat = issued + Math.min(maxAge, 600);
    clock.mockReturnValue(iat * 1000);
    env.EVER.fetch.mockRejectedValueOnce(new Error('dummy'));
    await expect(app.identity(current.request({ iat, nbf: iat, exp: iat + 120 }))).rejects.toMatchObject(
      {
        code: 'gateway_unavailable',
        retryable: true,
      },
    );
    expect(env.EVER.fetch).toHaveBeenCalledTimes(2);
  },
);

test('identity expires even on repeated verification of the same request', async () => {
  const app = createApp(bindings());
  const request = current.request();
  await app.identity(request);
  clock.mockReturnValue((issued + 120) * 1000);
  await expect(app.identity(request)).rejects.toMatchObject({ status: 401 });
});

test('withApp invokes the handler only with a checked identity and isolates each environment', async () => {
  const handler = jest.fn(async (request, { identity, app }, env) => {
    await app.requireRole(request, 'reader');
    return Response.json({ name: env.APP_NAME, kind: identity.kind });
  });
  const wrapped = withApp(handler);
  const env = bindings({ APP_NAME: 'Notes' });
  const normal = await wrapped(current.request(), env);
  expect(await normal.json()).toEqual({ name: 'Notes', kind: 'person' });
  const alternate = bindings();
  alternate.EVER.fetch.mockImplementation(async () => reply([next.key]));
  const wrong = await wrapped(current.request(), alternate);
  expect(wrong.status).toBe(401);
  expect(alternate.EVER.fetch).toHaveBeenCalledTimes(2);
  expect((await wrapped(new Request(home), env)).status).toBe(401);
  expect(handler).toHaveBeenCalledTimes(1);
  const denied = await wrapped(current.request({ roles: [] }), env);
  expect(denied.status).toBe(403);
  expect(await denied.json()).toMatchObject({ error: { code: 'no_access', requestId: 'req_sample' } });
});

test('rejects both redirect responses and a followed redirect even with otherwise valid keys', async () => {
  const env = bindings();
  const app = createApp(env);
  const redirect = Response.json(
    { keys: [current.key] },
    {
      status: 302,
      headers: { Location: 'https://other.example.test/' },
    },
  );
  const followed = Object.defineProperty(reply([current.key]), 'redirected', { value: true });
  env.EVER.fetch.mockResolvedValueOnce(redirect).mockResolvedValueOnce(followed);
  for (let attempt = 0; attempt < 2; attempt++) {
    await expect(app.identity(current.request())).rejects.toMatchObject({ code: 'gateway_unavailable' });
  }
  expect(env.EVER.fetch).toHaveBeenCalledTimes(2);
});

test('gateway failures are safe and never fall back to request data or public fetch', async () => {
  const env = bindings();
  const handler = jest.fn();
  const wrapped = withApp(handler);
  env.EVER.fetch
    .mockRejectedValueOnce(new Error('dummy'))
    .mockResolvedValueOnce(new Response('dummy', { status: 404 }))
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(new Response('dummy'));
  for (let i = 0; i < 4; i++) {
    const response = await wrapped(current.request(), env);
    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBeTruthy();
    expect(await response.text()).not.toContain('dummy');
  }
  expect(handler).not.toHaveBeenCalled();
});
