// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
const { createApp, withApp } = require('../dist/index.cjs');
const { createTestApp } = require('../dist/testing.cjs');

test('local app tests exercise the normal identity and role checks', async () => {
  const local = await createTestApp();
  const worker = withApp(async (request, { app, identity }) => {
    if (new URL(request.url).pathname === '/edit') await app.requireRole(request, 'editor');
    return Response.json({ kind: identity.kind, name: identity.name });
  });
  const visitor = await worker(await local.request('/'), local.env);
  expect(await visitor.json()).toEqual({ kind: 'nobody' });
  expect((await worker(await local.request('/edit'), local.env)).status).toBe(403);
  const editor = await local.request('/edit', { sub: 'per_reader', name: 'Renée', roles: ['editor'] });
  const response = await worker(editor, local.env);
  expect(await response.json()).toEqual({ kind: 'person', name: 'Renée' });
  expect(await createApp(local.env).identity(editor)).toMatchObject({ roles: ['editor'], env: 'local' });
});

test('each test has an isolated key and only the public key set is accessible', async () => {
  const a = await createTestApp();
  const b = await createTestApp();
  const request = await a.request('/');
  await expect(createApp(b.env).identity(request)).rejects.toMatchObject({ status: 401 });
  const path = '/.well-known/ever-apps/jwks.json';
  const binding = a.env.EVER;
  const keys = await (await binding.fetch(new Request(a.env.EVER_GATEWAY_URL + path))).json();
  expect(keys.keys[0]).toMatchObject({ use: 'sig', alg: 'ES256' });
  expect(keys.keys[0]).not.toHaveProperty('d');
  expect((await binding.fetch(new Request(a.env.EVER_APP_URL + path))).status).toBe(404);
  await expect(a.request('https://other.example.test/')).rejects.toThrow();
  expect(require('../dist/index.cjs')).not.toHaveProperty('createTestApp');
});
