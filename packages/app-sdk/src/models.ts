// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD
import type { AppIdentity } from '@ever-co/app-token';
import type { AppBindings, AppConfig } from './config.js';
import { AppError, type AppErrorCode } from './error.js';

export interface ModelList {
  object: 'list';
  data: { id: string; object: 'model'; owned_by?: string; limits?: unknown }[];
}

export interface ChatTool {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
    strict?: boolean;
  };
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: 'system' | 'developer' | 'user' | 'assistant' | 'tool';
  content:
    | string
    | null
    | readonly (
        | { type: 'text'; text: string }
        | { type: 'image_url'; image_url: { url: string; detail?: 'low' | 'high' | 'auto' } }
      )[];
  tool_calls?: readonly ToolCall[];
  tool_call_id?: string;
}

export interface ChatInput {
  model: string;
  messages: readonly ChatMessage[];
  tools?: readonly ChatTool[];
  stream?: boolean;
  response_format?: Record<string, unknown>;
  temperature?: number;
  max_tokens?: number;
  max_completion_tokens?: number;
}

export interface ChatCompletion {
  id: string;
  object: 'chat.completion';
  model: string;
  created: number;
  choices: {
    index: number;
    message: { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] };
    finish_reason: string;
  }[];
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

export interface ModelClient {
  models: { list(): Promise<ModelList> };
  chat: {
    completions: {
      /** The SSE response body streams directly from the binding. */
      create(input: ChatInput & { stream: true }): Promise<Response>;
      create(input: ChatInput & { stream?: false }): Promise<ChatCompletion>;
      create(input: ChatInput): Promise<ChatCompletion | Response>;
    };
  };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isList(value: unknown): value is ModelList {
  return (
    record(value) &&
    value.object === 'list' &&
    Array.isArray(value.data) &&
    value.data.every(
      (model) =>
        record(model) &&
        typeof model.id === 'string' &&
        model.object === 'model' &&
        (model.owned_by === undefined || typeof model.owned_by === 'string'),
    )
  );
}

function isCall(value: unknown): value is ToolCall {
  return (
    record(value) &&
    typeof value.id === 'string' &&
    value.type === 'function' &&
    record(value.function) &&
    typeof value.function.name === 'string' &&
    typeof value.function.arguments === 'string'
  );
}

function isCompletion(value: unknown): value is ChatCompletion {
  if (
    !record(value) ||
    value.object !== 'chat.completion' ||
    typeof value.id !== 'string' ||
    typeof value.model !== 'string' ||
    typeof value.created !== 'number' ||
    !Array.isArray(value.choices) ||
    !value.choices.length
  )
    return false;
  const usage = value.usage;
  if (
    usage !== undefined &&
    (!record(usage) ||
      typeof usage.prompt_tokens !== 'number' ||
      typeof usage.completion_tokens !== 'number' ||
      typeof usage.total_tokens !== 'number')
  )
    return false;
  return value.choices.every((choice) => {
    if (!record(choice) || typeof choice.index !== 'number' || typeof choice.finish_reason !== 'string')
      return false;
    const message = choice.message;
    return (
      record(message) &&
      message.role === 'assistant' &&
      (message.content === null || typeof message.content === 'string') &&
      (message.tool_calls === undefined ||
        (Array.isArray(message.tool_calls) && message.tool_calls.every(isCall)))
    );
  });
}

async function serviceError(response: Response): Promise<AppErrorCode> {
  const body: unknown = await response.json().catch(() => null);
  const code = record(body) && record(body.error) ? body.error.code : null;
  switch (code) {
    case 'invalid_request':
    case 'not_granted':
    case 'limit_reached':
    case 'approval_needed':
    case 'provider_error':
    case 'not_configured':
    case 'rate_limited':
    case 'gateway_unavailable':
    case 'sign_in_required':
    case 'no_access':
      return code;
  }
  switch (response.status) {
    case 400:
    case 413:
      return 'invalid_request';
    case 401:
      return 'sign_in_required';
    case 402:
      return 'limit_reached';
    case 403:
      return 'not_granted';
    case 404:
      return 'not_configured';
    case 429:
      return 'rate_limited';
    default:
      return 'gateway_unavailable';
  }
}

export function createModelClient(
  config: AppConfig,
  binding: AppBindings['EVER'],
  appToken: string | undefined,
  request: Request,
  authenticate: () => Promise<{ caller: AppIdentity; token: string }>,
): ModelClient {
  const { gatewayUrl } = config;

  async function send(path: '/models' | '/chat/completions', body?: string): Promise<Response> {
    // Use the exact bytes that passed verification, even if request headers change while awaiting keys.
    const { caller, token } = await authenticate();
    const headers = new Headers({ 'X-Ever-Identity': token });
    if (!config.local) {
      if (!appToken || !/^[\x21-\x7e]+$/.test(appToken))
        throw new AppError('not_configured', request, gatewayUrl);
      if (caller.kind === 'nobody') throw new AppError('sign_in_required', request, gatewayUrl);
      headers.set('Authorization', 'Bearer ' + appToken);
    }
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    let response: Response;
    try {
      response = await binding.fetch(
        new Request(gatewayUrl + '/v1/ai' + path, {
          headers,
          redirect: 'manual',
          signal: request.signal,
          ...(body === undefined ? { method: 'GET' } : { method: 'POST', body }),
        }),
      );
    } catch {
      throw new AppError('gateway_unavailable', request, gatewayUrl);
    }
    if (response.redirected || (response.status >= 300 && response.status < 400)) {
      throw new AppError('gateway_unavailable', request, gatewayUrl);
    }
    if (response.status !== 200) throw new AppError(await serviceError(response), response, gatewayUrl);
    return response;
  }

  async function list(): Promise<ModelList> {
    const response = await send('/models');
    const data: unknown = await response.json().catch(() => null);
    if (!isList(data)) throw new AppError('provider_error', response, gatewayUrl);
    return data;
  }

  function create(input: ChatInput & { stream: true }): Promise<Response>;
  function create(input: ChatInput & { stream?: false }): Promise<ChatCompletion>;
  function create(input: ChatInput): Promise<ChatCompletion | Response>;
  async function create(input: ChatInput): Promise<ChatCompletion | Response> {
    let body: string;
    const stream = input?.stream === true;
    try {
      body = JSON.stringify(input);
      if (!body) throw new Error();
    } catch {
      throw new AppError('invalid_request', request, gatewayUrl);
    }
    const response = await send('/chat/completions', body);
    if (stream) {
      const type = response.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase();
      if (type !== 'text/event-stream' || !response.body)
        throw new AppError('provider_error', response, gatewayUrl);
      const headers = new Headers({ 'Content-Type': type, 'Cache-Control': 'no-store' });
      const id = response.headers.get('X-Ever-Request-Id');
      if (id && /^[\w.-]{1,128}$/.test(id)) headers.set('X-Ever-Request-Id', id);
      return new Response(response.body, { headers });
    }
    const data: unknown = await response.json().catch(() => null);
    if (!isCompletion(data)) throw new AppError('provider_error', response, gatewayUrl);
    return data;
  }

  return { models: { list }, chat: { completions: { create } } };
}
