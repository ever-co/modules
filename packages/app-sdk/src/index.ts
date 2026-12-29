// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
import { verifyAppIdentity, type AppIdentity } from '@ever-co/app-token';
import { readAppConfig, type AppBindings, type AppConfig } from './config.js';
import { AppError } from './error.js';
import { createModelClient, type ModelClient } from './models.js';

export type { AppIdentity };
export { readAppConfig, type AppBindings, type AppConfig } from './config.js';
export { AppError, type AppErrorCode } from './error.js';
export type {
  ChatCompletion,
  ChatInput,
  ChatMessage,
  ChatTool,
  ModelClient,
  ModelList,
  ToolCall,
} from './models.js';

export interface App {
  readonly config: AppConfig;
  identity(request: Request): Promise<AppIdentity>;
  requireRole(request: Request, role: string): Promise<AppIdentity>;
  ai(request: Request): ModelClient;
}

export interface AppContext {
  readonly app: App;
  readonly identity: AppIdentity;
}

function lifetime(headers: Headers): number {
  const policy = headers.get('Cache-Control') ?? '';
  if (/\bno-(store|cache)\b/i.test(policy)) return 0;
  const maxAge = Number(/(?:^|,)\s*max-age=(\d+)/i.exec(policy)?.[1] ?? 600);
  const age = Number(headers.get('Age') ?? 0);
  return Number.isFinite(age) && age >= 0 ? Math.max(0, Math.min(600, maxAge) - age) * 1000 : 0;
}

/** Create a verifier scoped to one deployment and its private gateway binding. */
export function createApp(env: AppBindings): App {
  const config = readAppConfig(env);
  const { gatewayUrl: issuer, appId, environment } = config;
  const scope = { issuer, appId, environment };
  const binding = env.EVER;
  const appToken = env.EVER_APP_TOKEN;
  let cache: { keys: unknown; readAt: number; expires: number } | undefined;

  async function load(request: Request, refresh: boolean): Promise<unknown> {
    const now = Date.now();
    if (!refresh && cache && now >= cache.readAt && now < cache.expires) return cache.keys;
    cache = undefined;
    try {
      const result = await binding.fetch(
        new Request(issuer + '/.well-known/ever-apps/jwks.json', {
          // A worker binding supports manual redirects. Refuse them before reading any keys.
          redirect: 'manual',
        }),
      );
      if (result.status !== 200 || result.redirected) throw new Error();
      const keys: unknown = await result.json();
      if (!keys || typeof keys !== 'object' || !('keys' in keys) || !Array.isArray(keys.keys))
        throw new Error();
      cache = { keys, readAt: now, expires: now + lifetime(result.headers) };
      return keys;
    } catch {
      throw new AppError('gateway_unavailable', request, issuer);
    }
  }

  async function authenticate(request: Request) {
    const token = request.headers.get('X-Ever-Identity');
    if (!token) throw new AppError('sign_in_required', request, issuer);
    const verify = async (refresh: boolean) => {
      const keys = await load(request, refresh);
      return verifyAppIdentity(token, keys, scope, Math.floor(Date.now() / 1000));
    };
    let check = await verify(false);
    if (!check.ok && check.code === 'unknown_key') check = await verify(true);
    if (!check.ok || check.identity.exp <= Math.floor(Date.now() / 1000)) {
      throw new AppError('sign_in_required', request, issuer);
    }
    return { caller: check.identity, token };
  }

  async function identity(request: Request): Promise<AppIdentity> {
    return (await authenticate(request)).caller;
  }

  async function requireRole(request: Request, role: string): Promise<AppIdentity> {
    const caller = await identity(request);
    if (!caller.roles.includes(role)) throw new AppError('no_access', request, issuer);
    return caller;
  }

  function ai(request: Request): ModelClient {
    return createModelClient(config, binding, appToken, request, () => authenticate(request));
  }

  return Object.freeze({ config, identity, requireRole, ai });
}

/** Wrap a worker fetch handler. Public routes can have a verified visitor with kind 'nobody'. */
export function withApp<Env extends AppBindings = AppBindings>(
  handler: (request: Request, context: AppContext, env: Env) => Response | Promise<Response>,
): (request: Request, env: Env) => Promise<Response> {
  return async (request, env) => {
    try {
      const app = createApp(env);
      const identity = await app.identity(request);
      return await handler(request, { app, identity }, env);
    } catch (error) {
      if (error instanceof AppError) return error.toResponse();
      throw error;
    }
  };
}
