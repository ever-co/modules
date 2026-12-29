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
interface ModelList {
  object: 'list';
  data: {
    id: string;
    object: 'model';
    owned_by?: string;
    limits?: unknown;
  }[];
}
interface ChatTool {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
    strict?: boolean;
  };
}
interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}
interface ChatMessage {
  role: 'system' | 'developer' | 'user' | 'assistant' | 'tool';
  content: string | null | readonly ({
    type: 'text';
    text: string;
  } | {
    type: 'image_url';
    image_url: {
      url: string;
      detail?: 'low' | 'high' | 'auto';
    };
  })[];
  tool_calls?: readonly ToolCall[];
  tool_call_id?: string;
}
interface ChatInput {
  model: string;
  messages: readonly ChatMessage[];
  tools?: readonly ChatTool[];
  stream?: boolean;
  response_format?: Record<string, unknown>;
  temperature?: number;
  max_tokens?: number;
  max_completion_tokens?: number;
}
interface ChatCompletion {
  id: string;
  object: 'chat.completion';
  model: string;
  created: number;
  choices: {
    index: number;
    message: {
      role: 'assistant';
      content: string | null;
      tool_calls?: ToolCall[];
    };
    finish_reason: string;
  }[];
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}
interface ModelClient {
  models: {
    list(): Promise<ModelList>;
  };
  chat: {
    completions: {
      /** The SSE response body streams directly from the binding. */
      create(input: ChatInput & {
        stream: true;
      }): Promise<Response>;
      create(input: ChatInput & {
        stream?: false;
      }): Promise<ChatCompletion>;
      create(input: ChatInput): Promise<ChatCompletion | Response>;
    };
  };
}
declare const errors: {
  readonly sign_in_required: readonly [401, "A verified app identity is required.", "Reopen this app from the gateway."];
  readonly no_access: readonly [403, "The required role is missing.", "Ask the app owner for access."];
  readonly app_not_ready: readonly [503, "The app settings are incomplete or invalid.", "Check the worker bindings."];
  readonly gateway_unavailable: readonly [503, "The gateway is unavailable.", "Try again shortly."];
  readonly invalid_request: readonly [400, "The model request is invalid.", "Check the messages and request size."];
  readonly not_granted: readonly [403, "The model class is unavailable to this app.", "Check the declared classes and grants."];
  readonly approval_needed: readonly [403, "This call needs approval.", "Request approval from the workspace owner."];
  readonly limit_reached: readonly [402, "A spending limit was reached.", "Check the remaining allowance and reset time."];
  readonly rate_limited: readonly [429, "Too many calls.", "Try again after the rate limit resets."];
  readonly provider_error: readonly [502, "The model returned an unusable answer.", "Check model availability."];
  readonly not_configured: readonly [503, "The model service is unavailable.", "Check the model settings for this deployment."];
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
  constructor(code: AppErrorCode, request?: Request | Response, gatewayUrl?: string);
  toResponse(): Response;
}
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
/** Create a verifier scoped to one deployment and its private gateway binding. */
export declare function createApp(env: AppBindings): App;
/** Wrap a worker fetch handler. Public routes can have a verified visitor with kind 'nobody'. */
export declare function withApp<Env extends AppBindings = AppBindings>(handler: (request: Request, context: AppContext, env: Env) => Response | Promise<Response>): (request: Request, env: Env) => Promise<Response>;
export { type AppBindings, type AppConfig, type AppErrorCode, type AppIdentity, type ChatCompletion, type ChatInput, type ChatMessage, type ChatTool, type ModelClient, type ModelList, type ToolCall, readAppConfig };
```

## dist/index.d.ts

```ts
import { AppIdentity } from "@ever-co/app-token";
import { n as AppConfig, r as readAppConfig, t as AppBindings } from "./config-4a4edb99.js";
interface ModelList {
  object: 'list';
  data: {
    id: string;
    object: 'model';
    owned_by?: string;
    limits?: unknown;
  }[];
}
interface ChatTool {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
    strict?: boolean;
  };
}
interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}
interface ChatMessage {
  role: 'system' | 'developer' | 'user' | 'assistant' | 'tool';
  content: string | null | readonly ({
    type: 'text';
    text: string;
  } | {
    type: 'image_url';
    image_url: {
      url: string;
      detail?: 'low' | 'high' | 'auto';
    };
  })[];
  tool_calls?: readonly ToolCall[];
  tool_call_id?: string;
}
interface ChatInput {
  model: string;
  messages: readonly ChatMessage[];
  tools?: readonly ChatTool[];
  stream?: boolean;
  response_format?: Record<string, unknown>;
  temperature?: number;
  max_tokens?: number;
  max_completion_tokens?: number;
}
interface ChatCompletion {
  id: string;
  object: 'chat.completion';
  model: string;
  created: number;
  choices: {
    index: number;
    message: {
      role: 'assistant';
      content: string | null;
      tool_calls?: ToolCall[];
    };
    finish_reason: string;
  }[];
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}
interface ModelClient {
  models: {
    list(): Promise<ModelList>;
  };
  chat: {
    completions: {
      /** The SSE response body streams directly from the binding. */
      create(input: ChatInput & {
        stream: true;
      }): Promise<Response>;
      create(input: ChatInput & {
        stream?: false;
      }): Promise<ChatCompletion>;
      create(input: ChatInput): Promise<ChatCompletion | Response>;
    };
  };
}
declare const errors: {
  readonly sign_in_required: readonly [401, "A verified app identity is required.", "Reopen this app from the gateway."];
  readonly no_access: readonly [403, "The required role is missing.", "Ask the app owner for access."];
  readonly app_not_ready: readonly [503, "The app settings are incomplete or invalid.", "Check the worker bindings."];
  readonly gateway_unavailable: readonly [503, "The gateway is unavailable.", "Try again shortly."];
  readonly invalid_request: readonly [400, "The model request is invalid.", "Check the messages and request size."];
  readonly not_granted: readonly [403, "The model class is unavailable to this app.", "Check the declared classes and grants."];
  readonly approval_needed: readonly [403, "This call needs approval.", "Request approval from the workspace owner."];
  readonly limit_reached: readonly [402, "A spending limit was reached.", "Check the remaining allowance and reset time."];
  readonly rate_limited: readonly [429, "Too many calls.", "Try again after the rate limit resets."];
  readonly provider_error: readonly [502, "The model returned an unusable answer.", "Check model availability."];
  readonly not_configured: readonly [503, "The model service is unavailable.", "Check the model settings for this deployment."];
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
  constructor(code: AppErrorCode, request?: Request | Response, gatewayUrl?: string);
  toResponse(): Response;
}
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
/** Create a verifier scoped to one deployment and its private gateway binding. */
export declare function createApp(env: AppBindings): App;
/** Wrap a worker fetch handler. Public routes can have a verified visitor with kind 'nobody'. */
export declare function withApp<Env extends AppBindings = AppBindings>(handler: (request: Request, context: AppContext, env: Env) => Response | Promise<Response>): (request: Request, env: Env) => Promise<Response>;
export { type AppBindings, type AppConfig, type AppErrorCode, type AppIdentity, type ChatCompletion, type ChatInput, type ChatMessage, type ChatTool, type ModelClient, type ModelList, type ToolCall, readAppConfig };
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
