// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { Buffer } from 'node:buffer';
import { CheckFailure } from './checker.js';
import type { Checker, FailureReason } from './checker.js';
import type { Content, ContentKind } from './content.js';
import type { CheckRequest } from './requests.js';

const DEFAULT_MAX_BYTES = 1_048_576;
const LOOPBACK = /^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\])$/;

export type CheckerHeaders = Readonly<Record<string, string>>;

export interface HttpCheckerOptions<Reading> {
  readonly name: string;
  readonly kinds: readonly ContentKind[];
  /** An `https:` address. `http:` is accepted towards a loopback host only. */
  readonly url: string;
  /** Give a function to read a secret at the moment it is needed. It runs for every check. */
  readonly headers?: CheckerHeaders | (() => CheckerHeaders | Promise<CheckerHeaders>);
  readonly request: (content: Content) => CheckRequest;
  /** Turn the parsed answer into a reading. Throw when it cannot be read. */
  readonly read: (answer: unknown, kind: ContentKind) => Reading;
  /**
   * Replaces the platform's `fetch`, for example to route through a proxy. It is called with
   * `redirect: 'manual'` and a signal, and has to honour both.
   */
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** The longest answer to read, in bytes. 1 MiB by default. */
  readonly maxBytes?: number;
}

function endpoint(input: string): string {
  const url = URL.parse(input);
  if (url === null) throw new TypeError('Invalid checker URL');
  const encrypted = url.protocol === 'https:';
  const local = url.protocol === 'http:' && LOOPBACK.test(url.hostname);
  if (!encrypted && !local) throw new TypeError('A checker URL must use https');
  if (url.username || url.password) throw new TypeError('A checker URL must not hold credentials');
  return url.href;
}

/** Keep the category of a failure and drop its message and cause: they could quote what was sent. */
async function step<T>(signal: AbortSignal, reason: FailureReason, work: () => T | Promise<T>): Promise<T> {
  try {
    signal.throwIfAborted();
    return await work();
  } catch (error) {
    if (error instanceof CheckFailure) throw error;
    if (signal.aborted) throw new CheckFailure('timeout');
    throw new CheckFailure(reason);
  }
}

function encode(request: CheckRequest): { readonly type: string; readonly body: string | Uint8Array<ArrayBuffer> } {
  if ('json' in request) return { type: 'application/json', body: JSON.stringify(request.json) };
  return { type: request.mediaType, body: new Uint8Array(request.bytes) };
}

async function resolveHeaders(given: HttpCheckerOptions<unknown>['headers']): Promise<Headers> {
  if (typeof given === 'function') return new Headers(await given());
  return new Headers(given);
}

async function readBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new CheckFailure('unreadable');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Post content to an HTTP endpoint and read its JSON answer. Redirects are not followed. */
export function httpChecker<Reading>(options: HttpCheckerOptions<Reading>): Checker<Reading> {
  const { name, headers: given, request, read, maxBytes = DEFAULT_MAX_BYTES } = options;
  const send = options.fetch ?? ((target: string, init: RequestInit) => fetch(target, init));
  const url = endpoint(options.url);
  const kinds = Object.freeze([...options.kinds]);
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new RangeError('Invalid answer limit');

  async function prepare(content: Content, signal: AbortSignal): Promise<RequestInit> {
    const { type, body } = encode(request(content));
    const headers = await resolveHeaders(given);
    headers.set('accept', 'application/json');
    headers.set('content-type', type);
    return { method: 'POST', headers, body, redirect: 'manual', signal };
  }

  async function check(content: Content, signal: AbortSignal): Promise<Reading> {
    const init = await step(signal, 'failed', () => prepare(content, signal));
    const response = await step(signal, 'unreachable', () => send(url, init));
    if (!response.ok) {
      response.body?.cancel().catch(() => undefined);
      throw new CheckFailure('refused');
    }
    const bytes = await step(signal, 'unreachable', () => readBytes(response, maxBytes));
    return step(signal, 'unreadable', () => {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return read(JSON.parse(text), content.kind);
    });
  }

  return Object.freeze({ name, kinds, check });
}
