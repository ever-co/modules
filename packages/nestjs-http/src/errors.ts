// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { STATUS_CODES } from 'node:http';
import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter, type HttpServer } from '@nestjs/common';

export interface PublicErrorRule {
  readonly code: string;
  readonly status: number;
  /** Static text reviewed for public display. */
  readonly message: string;
}

export interface HttpErrorOptions {
  readonly adapter: Pick<HttpServer, 'reply' | 'isHeadersSent' | 'end'>;
  readonly isDomainError: (input: unknown) => input is Error & { readonly code: string };
  readonly rules: readonly PublicErrorRule[];
  /** Supply only server-issued IDs and static route templates. */
  readonly context?: (host: ArgumentsHost) => { readonly traceId?: string; readonly path?: string };
}

export interface ApiErrorBody {
  readonly statusCode: number;
  readonly error: string;
  readonly message: string;
  readonly code: string;
  readonly timestamp: string;
  readonly path: string;
  readonly traceId: string;
}

function status(value: number): boolean {
  return Number.isInteger(value) && value >= 400 && value <= 599;
}

function validCode(code: string): boolean {
  return typeof code === 'string' && code.length <= 80 && /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/.test(code);
}

/** Name an error without carrying any request data or user-provided text. */
export class ApiException extends HttpException {
  readonly code: string;

  constructor(statusCode: number, code: string) {
    if (!status(statusCode) || !validCode(code)) throw new TypeError('Invalid API error');
    const error = STATUS_CODES[statusCode] ?? 'Request failed';
    super({ statusCode, error, message: error }, statusCode);
    this.code = code;
  }
}

function fallback(statusCode = 500): PublicErrorRule {
  return {
    code: statusCode >= 500 ? 'INTERNAL_ERROR' : 'HTTP_ERROR', status: statusCode,
    message: STATUS_CODES[statusCode] ?? 'Request failed',
  };
}

function requestContext(host: ArgumentsHost, resolve: HttpErrorOptions['context']) {
  try {
    const { traceId, path } = resolve?.(host) ?? {};
    return {
      traceId: typeof traceId === 'string' && /^[a-zA-Z0-9._-]{1,128}$/.test(traceId) ? traceId : '',
      path: typeof path === 'string' && /^\/[a-zA-Z0-9/:._{}-]{0,255}$/.test(path) ? path : '',
    };
  } catch {
    return { traceId: '', path: '' };
  }
}

/** Install only on HTTP routes. No global registration or implicit request lookup. */
export class HttpErrorFilter implements ExceptionFilter<unknown> {
  readonly #options: HttpErrorOptions;
  readonly #rules = new Map<string, PublicErrorRule>();

  constructor(options: HttpErrorOptions) {
    const { adapter, isDomainError, rules } = options;
    if (typeof isDomainError !== 'function' || typeof adapter?.reply !== 'function' ||
        typeof adapter.isHeadersSent !== 'function' || typeof adapter.end !== 'function' || !Array.isArray(rules)) {
      throw new TypeError('Invalid HTTP error options');
    }
    for (const { code, status: value, message } of rules) {
      if (!validCode(code) || this.#rules.has(code) || !status(value) || value >= 500 ||
          typeof message !== 'string' || !message.trim() || message.length > 512 || /\p{Cc}/u.test(message)) {
        throw new TypeError('Invalid or duplicate public error rule');
      }
      this.#rules.set(code, { code, status: value, message });
    }
    this.#options = { ...options };
  }

  #classify(error: unknown): PublicErrorRule {
    try {
      if (error instanceof HttpException) {
        const value = error.getStatus();
        if (!status(value)) return fallback();
        if (error instanceof ApiException) {
          const rule = this.#rules.get(error.code);
          if (rule?.status === value) return rule;
        }
        return fallback(value);
      }
      if (error instanceof Error && this.#options.isDomainError(error) === true) {
        return this.#rules.get(error.code) ?? fallback();
      }
    } catch {
      return fallback();
    }
    return fallback();
  }

  catch(error: unknown, host: ArgumentsHost): unknown {
    if (host.getType() !== 'http') throw error;
    const { adapter, context } = this.#options;
    const response = host.switchToHttp().getResponse<unknown>();
    if (adapter.isHeadersSent(response)) return adapter.end(response);
    const rule = this.#classify(error);
    const body: ApiErrorBody = {
      statusCode: rule.status, error: STATUS_CODES[rule.status] ?? 'Request failed',
      code: rule.code, message: rule.message, timestamp: new Date().toISOString(),
      ...requestContext(host, context),
    };
    return adapter.reply(response, body, rule.status);
  }
}

Catch()(HttpErrorFilter);
