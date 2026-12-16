# @ever-co/nestjs-http

Opt in at the HTTP boundary of a NestJS host. The package registers no global behavior. Keep the host's authentication, authorization, error reporting and transport-specific handling in place.

## Parse requests

Bind an instance of `PageQueryPipe` to the page object. The default is page 1 with 20 records. The default maximums are page 1000, 100 records and 512 characters per cursor. Choose one of `number`, `before` or `after` with an optional `limit`. Page numbers and limits are positive canonical decimal strings. The pipe rejects extra keys, repeated values, accessors and mixed modes. Configure the query parser to preserve repeated keys as arrays. Cursors are opaque. The resource must verify and bind each cursor to the authorized scope before use.

`DtoPipe<T>` takes a synchronous or asynchronous decoder. Return `{ ok: true, value }` for a decoded DTO or `{ ok: false }` for a validation failure. Throw unexpected errors so the host can report server failures separately.

## Translate exceptions

```ts
const filter = new HttpErrorFilter({
  adapter: app.getHttpAdapter(),
  isDomainError,
  rules: [{ code: 'STOCK_LOW', status: 409, message: 'Stock unavailable' }],
  context: host => verifiedRequestMetadata(host),
});
```

Pass the live guard from the same error package used by the domain. Never classify arbitrary JSON by its code. Apply the filter only to the intended HTTP routes. The optional context callback supplies a server-issued trace identifier and a static route template. Never pass a request URL, raw header or user identifier. Keep diagnostics and confidential details in the host's private error reporting.

A matched domain error emits the rule's reviewed message. `ApiException` carries a status and stable code. Its rule must also match its status. Other HTTP exceptions retain valid 4xx or 5xx statuses with generic text. Unrecognized errors produce 500. The filter does not render exceptions on other transports. It ends an already-started response instead of sending another body.
