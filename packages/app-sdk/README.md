# @ever-co/app-sdk

Use a gateway identity and request model answers in a worker. The SDK reads the private `EVER` binding and deployment settings supplied by the host. It checks signatures with `@ever-co/app-token` and Web Crypto.

## Guidance for coding agents

Start with the [authoring guide](agents/authoring.md) in the installed package. A project with a local dependency can point its `AGENTS.md` to `node_modules/@ever-co/app-sdk/agents/authoring.md`. The first line names the SDK version. After an upgrade, reopen the guide from the installed package and check that its version matches the package manifest.

The [build prompt](agents/build.md) covers a local preview. The [setup prompt](agents/setup.md) separates preparation from decisions that require a person.

## A worker with one protected route

```ts
import { withApp, type AppBindings } from '@ever-co/app-sdk'

interface Env extends AppBindings {
  NOTES_TITLE: string
}

export default {
  fetch: withApp<Env>(async (request, { app, identity }, env) => {
    if (new URL(request.url).pathname === '/edit') {
      await app.requireRole(request, 'editor')
      return new Response('Editor access granted')
    }
    const greeting = identity.kind === 'person' ? identity.name ?? 'Reader' : 'Visitor'
    return Response.json({ title: env.NOTES_TITLE, greeting })
  }),
}
```

Bundle this entry point and its imports into your worker’s JavaScript output. Give the app an `editor` role and assign it to the people who may edit. Only grant a role when it is present in the signed identity. A gateway can issue a verified visitor identity on a public route. The visitor has kind `nobody` and no roles.

## Use your own handler

```ts
import { AppError, createApp, type AppBindings } from '@ever-co/app-sdk'

export default {
  async fetch(request: Request, env: AppBindings) {
    try {
      const app = createApp(env)
      const person = await app.requireRole(request, 'user')
      return Response.json({ kind: person.kind, environment: app.config.environment })
    } catch (error) {
      if (error instanceof AppError) return error.toResponse()
      throw error
    }
  },
}
```

`await app.identity(request)` returns checked claims, including the subject, kind, workspace, roles and environment. Use the workspace and subject together when looking up records. Check the kind before assuming a person is present. The same role may also be assigned to an agent or service. Keep the token, profile and full set of claims out of logs and error pages.

`withApp` checks identity before calling the handler and turns `AppError` into an HTTP response. Other exceptions reach the worker runtime.

| Code | HTTP | Action |
| --- | --- | --- |
| `sign_in_required` | 401 | Open the app through the gateway again. |
| `no_access` | 403 | Request the missing role from the app owner. |
| `app_not_ready` | 503 | Check deployment settings and the private binding. |
| `gateway_unavailable` | 503 | Retry after the interval in `Retry-After`. |
| `invalid_request` | 400 | Check the model, message format and body size. |
| `not_granted` | 403 | Check the declared model classes and grants. |
| `approval_needed` | 403 | Request workspace approval. |
| `limit_reached` | 402 | Check the spending allowance and reset time. |
| `rate_limited` | 429 | Wait before making another request. |
| `provider_error` | 502 | Check model availability before trying again. |
| `not_configured` | 503 | Check the deployment’s model settings and service binding. |

An `AppError` includes `code`, `status`, `help`, `retryable`, and the request ID and gateway home URL when available as `requestId` and `fixUrl`.

## Ask a model

Declare the classes your app needs under `spec.ai`. For example, a local development worker can declare this class.

```yaml
ai:
  classes:
    - name: chat
      purpose: Respond to a question in the notes editor
```

In the worker, use `app.ai(request)` to scope model calls to the current request. This example lists available classes on `/models`, streams on `/stream` and returns a regular chat completion on other paths.

```ts
import { withApp, type ChatInput } from '@ever-co/app-sdk'

export default {
  fetch: withApp(async (request, { app }) => {
    await app.requireRole(request, 'user')
    const ai = app.ai(request)
    const path = new URL(request.url).pathname
    if (path === '/models') return Response.json(await ai.models.list())
    const input = {
      model: 'chat',
      messages: [{ role: 'user', content: 'Hello' }],
    } satisfies ChatInput
    if (path === '/stream') {
      return ai.chat.completions.create({ ...input, stream: true })
    }
    const answer = await ai.chat.completions.create(input)
    return Response.json(answer)
  }),
}
```

Each call verifies the original signed identity. The SDK sends it to the private binding along with the deployment’s app token on hosted targets. It ignores incoming cookies and authorization headers and refuses redirects. A hosted call requires a signed principal and an app credential. Keep the token in the worker binding and restrict access to model routes before calling the service.

The local development gateway serves an offline echo model for declared `chat`, `fast` and `reasoning` classes. It accepts up to 64 KiB of JSON and echoes the last user text. To test a tool call, include `#tool` as a separate word in that text and supply a `tools` array with a function definition. Inspect `answer.choices[0]?.message.tool_calls` and validate names, arguments and permissions yourself. Neither the SDK nor the echo model executes a tool. A signed local installation does not start the echo service.

With `stream: true`, the result is a `Response` carrying server-sent events. Return it directly to preserve streaming and cancellation. The SDK checks the status and content type before returning a stream. Handle transport errors while reading the body. A started stream is never replayed automatically.

## Test with signed requests

Import the test gateway only in tests. It creates a new in-memory key pair for each test app. The worker runs its normal identity checks against that app’s private binding. A different test app will reject the same request.

```ts
import { createApp } from '@ever-co/app-sdk'
import { createTestApp } from '@ever-co/app-sdk/testing'

const local = await createTestApp()
const app = createApp(local.env)
const visitor = await app.identity(await local.request('/'))
const request = await local.request('/edit', { sub: 'per_reader', roles: ['editor'] })
const editor = await app.requireRole(request, 'editor')
if (visitor.kind !== 'nobody' || editor.sub !== 'per_reader') throw new Error('Unexpected caller')
```

The test binding only serves its own public key set. It never opens a listener or calls a remote service.

## Deployment settings

`readAppConfig(env)` validates these bindings before the first key lookup. The resulting `AppConfig` exposes only the app ID, app and gateway origins, environment and local-mode flag.

| Binding | Meaning |
| --- | --- |
| `EVER` | Private gateway binding with a Fetch API method |
| `EVER_APP_ID` | App identifier such as `app_notes` |
| `EVER_APP_URL` | Origin where the app is served |
| `EVER_GATEWAY_URL` | Gateway origin and expected token issuer |
| `EVER_ENVIRONMENT` | Exact deployment environment, including any preview name |

A worker uses the private binding for the gateway’s public key set. The SDK sends a new GET request without user headers, credentials or redirects. A verifier caches keys for at most ten minutes, honors shorter cache lifetimes and retries an unknown key once. Every request still needs a signed identity for this app and environment.

Use HTTPS on deployed origins. Local development uses `local` and loopback addresses. A signed local installation uses `development` and does not enable local mode. On loopback, omit `EVER_APP_TOKEN` and keep any `EVER_SERVICES_URL` on loopback. A worker needs neither value for identity checks.
