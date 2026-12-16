// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { BadRequestException, type PipeTransform } from '@nestjs/common';

export type DecodeResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false };

export type Decode<T> = (input: unknown) => DecodeResult<T> | Promise<DecodeResult<T>>;

/** Use a reviewed host decoder. A failed validation carries no request values into the response. */
export class DtoPipe<T> implements PipeTransform<unknown, Promise<T>> {
  readonly #decode: Decode<T>;

  constructor(decode: Decode<T>) {
    if (typeof decode !== 'function') throw new TypeError('Expected a DTO decoder');
    this.#decode = decode;
  }

  async transform(input: unknown): Promise<T> {
    const result = await this.#decode(input);
    if (result?.ok === false) throw new BadRequestException('Invalid request');
    if (result?.ok !== true || !Object.hasOwn(result, 'value')) throw new TypeError('Invalid decoder result');
    return result.value;
  }
}
