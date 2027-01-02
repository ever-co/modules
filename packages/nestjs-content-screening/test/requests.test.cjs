// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { inspect } = require('node:util');
const { chatRequest, moderationRequest, rawImageRequest, readChatAnswer } = require('../dist/index.cjs');

const text = { kind: 'text', text: 'hello' };
const bytes = Uint8Array.of(0, 1, 250, 255, 7);
const schema = { type: 'object', properties: { level: { type: 'string' } } };

test('a moderation request holds the content as its one input', () => {
  const request = moderationRequest('a-model');
  expect(request(text)).toEqual({ json: { model: 'a-model', input: [{ type: 'text', text: 'hello' }] } });
  expect(request({ kind: 'image', bytes, mediaType: 'image/webp' })).toEqual({
    json: {
      model: 'a-model',
      input: [{ type: 'image_url', image_url: { url: 'data:image/webp;base64,AAH6/wc=' } }],
    },
  });
});

test('only the bytes of the view are sent, not the rest of its buffer', () => {
  const image = { kind: 'image', bytes: bytes.subarray(1, 3), mediaType: 'image/png' };
  const [part] = moderationRequest('a-model')(image).json.input;
  expect(part.image_url.url).toBe('data:image/png;base64,Afo=');
});

test('a chat request keeps the instructions apart from the content', () => {
  const request = chatRequest({ model: 'a-model', instructions: 'Judge it.', schemaName: 'judgement', schema });
  expect(request(text).json).toEqual({
    model: 'a-model',
    messages: [
      { role: 'system', content: 'Judge it.' },
      { role: 'user', content: [{ type: 'text', text: 'hello' }] },
    ],
    response_format: { type: 'json_schema', json_schema: { name: 'judgement', strict: true, schema } },
    temperature: 0,
  });
});

test('extra fields are added to a chat request and replace none of its own', () => {
  const extra = { provider: { order: ['first'] }, model: 'another', messages: [], temperature: 1 };
  const request = chatRequest({ model: 'a-model', instructions: 'Judge it.', schemaName: 'judgement', schema, extra });
  const { json } = request(text);
  expect(json.provider).toEqual({ order: ['first'] });
  expect(json.model).toBe('a-model');
  expect(json.messages).toHaveLength(2);
  expect(json.temperature).toBe(0);
});

test('a raw request holds the image itself and takes no text', () => {
  expect(rawImageRequest({ kind: 'image', bytes, mediaType: 'image/gif' })).toEqual({ bytes, mediaType: 'image/gif' });
  expect(() => rawImageRequest(text)).toThrow(TypeError);
});

function answer(choice) {
  return { choices: [{ finish_reason: 'stop', message: { content: '{"level":"none"}' }, ...choice }] };
}

test('the object a chat model answered with is taken out of its message', () => {
  expect(readChatAnswer(answer())).toEqual({ level: 'none' });
  expect(readChatAnswer(answer({ message: { content: '{"level":"none"}', refusal: null } }))).toEqual({ level: 'none' });
});

test.each([
  ['cut off', answer({ finish_reason: 'length' })],
  ['filtered', answer({ finish_reason: 'content_filter' })],
  ['without a finish', answer({ finish_reason: undefined })],
  ['refused', answer({ message: { content: '{"level":"none"}', refusal: 'PRIVATE' } })],
  ['empty', answer({ message: { content: null } })],
  ['prose', answer({ message: { content: 'PRIVATE prose' } })],
  ['a list', answer({ message: { content: '[]' } })],
  ['null', answer({ message: { content: 'null' } })],
  ['without a message', answer({ message: undefined })],
  ['without a choice', { choices: [] }],
  ['without choices', { error: 'PRIVATE' }],
  ['no object', null],
])('an answer that is %s is unreadable', (_name, value) => {
  let failure;
  try {
    readChatAnswer(value);
  } catch (error) {
    failure = error;
  }
  expect(failure?.reason).toBe('unreadable');
  expect(inspect(failure, { depth: null, showHidden: true })).not.toContain('PRIVATE');
});
