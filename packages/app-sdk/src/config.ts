// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
import { AppError } from './error.js';

export interface AppBindings {
  readonly EVER: { fetch(request: Request): Promise<Response> };
  readonly EVER_APP_ID: string;
  readonly EVER_APP_URL: string;
  readonly EVER_GATEWAY_URL: string;
  readonly EVER_ENVIRONMENT: string;
  readonly EVER_SERVICES_URL?: string;
  readonly EVER_APP_TOKEN?: string;
}

/** Public deployment settings. No credentials or binding handles. */
export interface AppConfig {
  readonly appId: string;
  readonly appUrl: string;
  readonly gatewayUrl: string;
  readonly environment: string;
  readonly local: boolean;
}

function origin(value: string): URL {
  const url = new URL(value);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    (value !== url.origin && value !== url.origin + '/')
  ) {
    throw new AppError('app_not_ready');
  }
  return url;
}

function isLoopback(url: URL): boolean {
  const host = url.hostname;
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '[::1]' ||
    /^127(?:\.\d{1,3}){3}$/.test(host)
  );
}

/** Check the host-supplied scope before any key lookup. */
export function readAppConfig(env: AppBindings): AppConfig {
  try {
    const { EVER_APP_ID: appId, EVER_ENVIRONMENT: environment } = env;
    if (
      typeof env.EVER?.fetch !== 'function' ||
      typeof appId !== 'string' ||
      !/^app_[A-Za-z0-9_-]{1,64}$/.test(appId) ||
      typeof environment !== 'string' ||
      !/^[A-Za-z0-9._:-]{1,128}$/.test(environment)
    ) {
      throw new AppError('app_not_ready');
    }
    const app = origin(env.EVER_APP_URL);
    const gateway = origin(env.EVER_GATEWAY_URL);
    const local = environment === 'local';
    // Signed development installs also run on loopback. They never enter local mode.
    if (local || isLoopback(gateway) || isLoopback(app)) {
      if (
        (!local && environment !== 'development') ||
        !isLoopback(gateway) ||
        !isLoopback(app) ||
        env.EVER_APP_TOKEN !== undefined ||
        (env.EVER_SERVICES_URL !== undefined && !isLoopback(origin(env.EVER_SERVICES_URL)))
      ) {
        throw new AppError('app_not_ready');
      }
    } else if (gateway.protocol !== 'https:' || app.protocol !== 'https:') {
      throw new AppError('app_not_ready');
    }
    return Object.freeze({ appId, appUrl: app.origin, gatewayUrl: gateway.origin, environment, local });
  } catch {
    // URL exceptions may embed the value that failed to parse.
    throw new AppError('app_not_ready');
  }
}
