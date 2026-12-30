import assert from 'node:assert/strict'
import test from 'node:test'
import { examples, noteText } from '../src/notes.ts'

test('trim title and body without interpreting markup', () => {
  assert.deepEqual(noteText({ title: " Let's meet ", body: ' <garden> ' }), {
    title: "Let's meet", body: '<garden>'
  })
  for (const [title, body] of examples) assert.deepEqual(noteText({ title, body }), { title, body })
})

test('reject invalid and oversized notes', () => {
  for (const value of [
    null, {}, { title: true, body: 'text' }, { title: ' ', body: 'text' },
    { title: 'a', body: ' ' }, { title: 'a', body: 'abc\0' },
    { title: 'a'.repeat(81), body: 'text' }, { title: 'a', body: 'b'.repeat(4001) }
  ]) assert.equal(noteText(value), null)
})
