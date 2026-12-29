// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
import type { AppIdentity } from '@ever-co/app-token';
import type { AppBindings } from './config.js';

export interface TestPerson {
  readonly sub: string;
  readonly roles: readonly string[];
  readonly name?: string;
}

export interface TestApp {
  readonly env: AppBindings;
  /** A request for this app. Omit the person for a visitor with no roles. */
  request(path: string, person?: TestPerson): Promise<Request>;
}

const appUrl = 'http://test.localhost';
const issuer = 'http://apps.localhost';
const encoder = new TextEncoder();

function encoded(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function part(value: unknown): string {
  return encoded(encoder.encode(JSON.stringify(value)));
}

/** In-memory test gateway with an ephemeral, non-exportable signing key. */
export async function createTestApp(): Promise<TestApp> {
  const { subtle } = globalThis.crypto;
  const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
    'sign',
    'verify',
  ]);
  const { crv, kty, x, y } = await subtle.exportKey('jwk', pair.publicKey);
  const fields = { crv, kty, x, y };
  const kid = encoded(
    new Uint8Array(await subtle.digest('SHA-256', encoder.encode(JSON.stringify(fields)))),
  );
  const keys = [{ ...fields, kid, alg: 'ES256', use: 'sig' }];
  const header = part({ typ: 'ever-identity+jwt', alg: 'ES256', kid });

  const env = Object.freeze({
    EVER: Object.freeze({
      async fetch(request: Request) {
        if (request.method !== 'GET' || request.url !== issuer + '/.well-known/ever-apps/jwks.json') {
          return new Response(null, { status: 404 });
        }
        return Response.json({ keys });
      },
    }),
    EVER_APP_ID: 'app_local',
    EVER_APP_URL: appUrl,
    EVER_ENVIRONMENT: 'local',
    EVER_GATEWAY_URL: issuer,
  });

  async function request(path: string, person?: TestPerson): Promise<Request> {
    const url = new URL(path, appUrl);
    if (url.origin !== appUrl) throw new TypeError('Expected a local app path');
    const now = Math.floor(Date.now() / 1000);
    const claims: AppIdentity = {
      iss: issuer,
      aud: 'app:app_local:local',
      env: 'local',
      wks: 'wks_test',
      kind: person ? 'person' : 'nobody',
      sub: person?.sub ?? 'nobody',
      roles: person?.roles ?? [],
      ...(person?.name === undefined ? {} : { name: person.name }),
      iat: now,
      nbf: now,
      exp: now + 120,
      jti: globalThis.crypto.randomUUID(),
    };
    const input = header + '.' + part(claims);
    const signature = await subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      pair.privateKey,
      encoder.encode(input),
    );
    return new Request(url, {
      headers: {
        'X-Ever-Request-Id': globalThis.crypto.randomUUID(),
        'X-Ever-Identity': input + '.' + encoded(new Uint8Array(signature)),
      },
    });
  }
  return Object.freeze({ env, request });
}
