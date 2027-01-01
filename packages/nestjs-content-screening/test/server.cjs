// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

const { createServer } = require('node:http');
const { once } = require('node:events');
const { inspect } = require('node:util');

async function bodyOf(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** A loopback endpoint that records what it received before `answer(response, request)` replies. */
async function serve(answer) {
  const received = [];
  const server = createServer(async (request, response) => {
    const { method, url, headers } = request;
    received.push({ method, url, headers, body: await bodyOf(request) });
    answer(response, request);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    received,
    async close() {
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
    },
  };
}

function json(value, status = 200) {
  return (response) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(value));
  };
}

/** The category of a rejected check, after making sure that nothing marked PRIVATE is in the error. */
async function failureOf(check) {
  const error = await check.then(() => { throw new Error('Expected a failure'); }, (reason) => reason);
  expect(error.name).toBe('CheckFailure');
  expect(inspect(error, { depth: null, showHidden: true })).not.toContain('PRIVATE');
  expect(error.cause).toBeUndefined();
  return error.reason;
}

module.exports = { serve, json, failureOf };
