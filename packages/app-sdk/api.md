# API report

## dist/config-4a4edb99.d.cts

```ts
interface AppBindings {
  readonly EVER: {
    fetch(request: Request): Promise<Response>;
  };
  readonly EVER_APP_ID: string;
  readonly EVER_APP_URL: string;
  readonly EVER_GATEWAY_URL: string;
  readonly EVER_ENVIRONMENT: string;
  readonly EVER_SERVICES_URL?: string;
  readonly EVER_APP_TOKEN?: string;
}
/** Public deployment settings. No credentials or binding handles. */
interface AppConfig {
  readonly appId: string;
  readonly appUrl: string;
  readonly gatewayUrl: string;
  readonly environment: string;
  readonly local: boolean;
}
/** Check the host-supplied scope before any key lookup. */
declare function readAppConfig(env: AppBindings): AppConfig;
export { AppConfig as n, readAppConfig as r, AppBindings as t };
```

## dist/config-4a4edb99.d.ts

```ts
interface AppBindings {
  readonly EVER: {
    fetch(request: Request): Promise<Response>;
  };
  readonly EVER_APP_ID: string;
  readonly EVER_APP_URL: string;
  readonly EVER_GATEWAY_URL: string;
  readonly EVER_ENVIRONMENT: string;
  readonly EVER_SERVICES_URL?: string;
  readonly EVER_APP_TOKEN?: string;
}
/** Public deployment settings. No credentials or binding handles. */
interface AppConfig {
  readonly appId: string;
  readonly appUrl: string;
  readonly gatewayUrl: string;
  readonly environment: string;
  readonly local: boolean;
}
/** Check the host-supplied scope before any key lookup. */
declare function readAppConfig(env: AppBindings): AppConfig;
export { AppConfig as n, readAppConfig as r, AppBindings as t };
```

## dist/index.d.cts

```ts
import { AppIdentity } from "@ever-co/app-token";
import { n as AppConfig, r as readAppConfig, t as AppBindings } from "./config-4a4edb99.cjs";
declare const errors: {
  readonly sign_in_required: readonly [401, "A verified app identity is required.", "Reopen this app from the gateway."];
  readonly no_access: readonly [403, "The required role is missing.", "Ask the app owner for access."];
  readonly app_not_ready: readonly [503, "The app settings are incomplete or invalid.", "Check the worker bindings."];
  readonly gateway_unavailable: readonly [503, "Gateway keys are unavailable.", "Try again shortly."];
};
type AppErrorCode = keyof typeof errors;
/** Safe to report to the caller. Never includes request, token or upstream response contents. */
export declare class AppError extends Error {
  readonly code: AppErrorCode;
  readonly status: number;
  readonly help: string;
  readonly requestId: string | null;
  readonly fixUrl: string | null;
  readonly retryable: boolean;
  constructor(code: AppErrorCode, request?: Request, gatewayUrl?: string);
  toResponse(): Response;
}
export interface App {
  readonly config: AppConfig;
  identity(request: Request): Promise<AppIdentity>;
  requireRole(request: Request, role: string): Promise<AppIdentity>;
}
export interface AppContext {
  readonly app: App;
  readonly identity: AppIdentity;
}
/** Create a verifier scoped to one deployment and its private gateway binding. */
export declare function createApp(env: AppBindings): App;
/** Wrap a worker fetch handler. Public routes can have a verified visitor with kind 'nobody'. */
export declare function withApp<Env extends AppBindings = AppBindings>(handler: (request: Request, context: AppContext, env: Env) => Response | Promise<Response>): (request: Request, env: Env) => Promise<Response>;
export { type AppBindings, type AppConfig, type AppErrorCode, type AppIdentity, readAppConfig };
```

## dist/index.d.ts

```ts
import { AppIdentity } from "@ever-co/app-token";
import { n as AppConfig, r as readAppConfig, t as AppBindings } from "./config-4a4edb99.js";
declare const errors: {
  readonly sign_in_required: readonly [401, "A verified app identity is required.", "Reopen this app from the gateway."];
  readonly no_access: readonly [403, "The required role is missing.", "Ask the app owner for access."];
  readonly app_not_ready: readonly [503, "The app settings are incomplete or invalid.", "Check the worker bindings."];
  readonly gateway_unavailable: readonly [503, "Gateway keys are unavailable.", "Try again shortly."];
};
type AppErrorCode = keyof typeof errors;
/** Safe to report to the caller. Never includes request, token or upstream response contents. */
export declare class AppError extends Error {
  readonly code: AppErrorCode;
  readonly status: number;
  readonly help: string;
  readonly requestId: string | null;
  readonly fixUrl: string | null;
  readonly retryable: boolean;
  constructor(code: AppErrorCode, request?: Request, gatewayUrl?: string);
  toResponse(): Response;
}
export interface App {
  readonly config: AppConfig;
  identity(request: Request): Promise<AppIdentity>;
  requireRole(request: Request, role: string): Promise<AppIdentity>;
}
export interface AppContext {
  readonly app: App;
  readonly identity: AppIdentity;
}
/** Create a verifier scoped to one deployment and its private gateway binding. */
export declare function createApp(env: AppBindings): App;
/** Wrap a worker fetch handler. Public routes can have a verified visitor with kind 'nobody'. */
export declare function withApp<Env extends AppBindings = AppBindings>(handler: (request: Request, context: AppContext, env: Env) => Response | Promise<Response>): (request: Request, env: Env) => Promise<Response>;
export { type AppBindings, type AppConfig, type AppErrorCode, type AppIdentity, readAppConfig };
```

## dist/testing.d.cts

```ts
import { t as AppBindings } from "./config-4a4edb99.cjs";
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
/** In-memory test gateway with an ephemeral, non-exportable signing key. */
export declare function createTestApp(): Promise<TestApp>;
```

## dist/testing.d.ts

```ts
import { t as AppBindings } from "./config-4a4edb99.js";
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
/** In-memory test gateway with an ephemeral, non-exportable signing key. */
export declare function createTestApp(): Promise<TestApp>;
```
