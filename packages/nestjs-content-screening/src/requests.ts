// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import { Buffer } from 'node:buffer';
import { CheckFailure } from './checker.js';
import type { Content, ImageContent } from './content.js';

/** The body to post: a value to send as JSON, or bytes with their own content type. */
export type CheckRequest =
  | { readonly json: unknown }
  | { readonly bytes: Uint8Array; readonly mediaType: string };

export interface ChatRequestOptions {
  readonly model: string;
  /** What to judge. It goes into the system message, apart from the content. */
  readonly instructions: string;
  readonly schemaName: string;
  /** The JSON schema the model's answer has to follow. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** More fields for the body, for example provider routing. It cannot replace a field set here. */
  readonly extra?: Readonly<Record<string, unknown>>;
}

function dataUri(image: ImageContent): string {
  const { buffer, byteOffset, byteLength } = image.bytes;
  const base64 = Buffer.from(buffer, byteOffset, byteLength).toString('base64');
  return 'data:' + image.mediaType + ';base64,' + base64;
}

function contentPart(content: Content): Readonly<Record<string, unknown>> {
  if (content.kind === 'text') return { type: 'text', text: content.text };
  return { type: 'image_url', image_url: { url: dataUri(content) } };
}

/** Ask a moderation endpoint: `{ model, input: [part] }`. */
export function moderationRequest(model: string): (content: Content) => CheckRequest {
  return (content) => ({ json: { model, input: [contentPart(content)] } });
}

/** Ask a chat completions endpoint whose model can see. Read its answer with `readChatAnswer`. */
export function chatRequest(options: ChatRequestOptions): (content: Content) => CheckRequest {
  const { model, instructions, schemaName, schema, extra } = options;
  return (content) => ({
    json: {
      ...extra,
      model,
      messages: [
        { role: 'system', content: instructions },
        { role: 'user', content: [contentPart(content)] },
      ],
      response_format: { type: 'json_schema', json_schema: { name: schemaName, strict: true, schema } },
      temperature: 0,
    },
  });
}

/** Post the image itself, for a classifier that takes the bytes as its body. */
export function rawImageRequest(content: Content): CheckRequest {
  if (content.kind !== 'image') throw new TypeError('Expected an image');
  return { bytes: content.bytes, mediaType: content.mediaType };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  return !Array.isArray(value);
}

function field(value: unknown, key: string): unknown {
  if (!isRecord(value)) return undefined;
  return value[key];
}

function unreadable(): never {
  throw new CheckFailure('unreadable');
}

/** The parser's own error quotes the text, so it is replaced. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return unreadable();
  }
}

/**
 * The JSON object a chat model answered with, out of `choices[0].message.content`.
 *
 * Throws `unreadable` when the model refused, when the answer did not run to its end, or when it
 * holds anything else than one JSON object.
 */
export function readChatAnswer(answer: unknown): Record<string, unknown> {
  const choices = field(answer, 'choices');
  if (!Array.isArray(choices)) unreadable();
  const choice: unknown = choices[0];
  const message = field(choice, 'message');
  const content = field(message, 'content');
  const finished = field(choice, 'finish_reason') === 'stop';
  const refused = Boolean(field(message, 'refusal'));
  if (!finished || refused) unreadable();
  if (typeof content !== 'string') unreadable();
  const value = parseJson(content);
  if (!isRecord(value)) unreadable();
  return value;
}
