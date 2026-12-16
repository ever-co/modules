// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { BadRequestException, type PipeTransform } from '@nestjs/common';

export interface PageOptions {
  readonly defaultLimit?: number;
  readonly maxLimit?: number;
  readonly maxPage?: number;
  readonly maxCursorLength?: number;
}

export type PageRequest =
  | { readonly number: number; readonly limit: number; readonly after?: never; readonly before?: never }
  | { readonly after: string; readonly limit: number; readonly number?: never; readonly before?: never }
  | { readonly before: string; readonly limit: number; readonly number?: never; readonly after?: never };

function invalid(): never {
  throw new BadRequestException('Invalid page query');
}

function bounded(value: number, max: number): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new RangeError('Invalid page bounds');
  return value;
}

function read(value: unknown): Map<string, unknown> {
  const values = new Map<string, unknown>();
  try {
    if (!value || typeof value !== 'object') return invalid();
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return invalid();
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== 'string' || !['number', 'limit', 'before', 'after'].includes(key)) return invalid();
      const prop = Object.getOwnPropertyDescriptor(value, key);
      if (!prop?.enumerable || !('value' in prop) || typeof prop.value !== 'string') return invalid();
      values.set(key, prop.value);
    }
  } catch {
    return invalid();
  }
  return values;
}

function decimal(value: unknown, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,15}$/.test(value)) return invalid();
  const result = Number(value);
  return Number.isSafeInteger(result) && result <= max ? result : invalid();
}

/** Parse just the page part of a request. Cursors stay opaque until the resource verifies them. */
export class PageQueryPipe implements PipeTransform<unknown, PageRequest> {
  readonly #maxPage: number;
  readonly #defaultLimit: number;
  readonly #maxLimit: number;
  readonly #maxCursor: number;

  constructor(options: PageOptions = {}) {
    this.#maxLimit = bounded(options.maxLimit ?? 100, Number.MAX_SAFE_INTEGER);
    this.#defaultLimit = bounded(options.defaultLimit ?? Math.min(20, this.#maxLimit), this.#maxLimit);
    this.#maxPage = bounded(options.maxPage ?? 1000, Math.floor(Number.MAX_SAFE_INTEGER / this.#maxLimit));
    this.#maxCursor = bounded(options.maxCursorLength ?? 512, Number.MAX_SAFE_INTEGER);
  }

  transform(input: unknown): PageRequest {
    const values = read(input);
    const limit = decimal(values.get('limit'), this.#defaultLimit, this.#maxLimit);
    if (values.has('after') || values.has('before')) {
      if (values.has('number') || (values.has('before') && values.has('after'))) return invalid();
      const cursor = values.get('after') ?? values.get('before');
      if (typeof cursor !== 'string' || !cursor || cursor.length > this.#maxCursor ||
          /[\s\p{Cc}]/u.test(cursor)) return invalid();
      return values.has('after') ? Object.freeze({ after: cursor, limit }) : Object.freeze({ before: cursor, limit });
    }
    return Object.freeze({ number: decimal(values.get('number'), 1, this.#maxPage), limit });
  }
}
