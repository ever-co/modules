# @ever-co/app-sdk

Use a gateway identity in a worker. The SDK reads the private `EVER` binding and deployment settings supplied by the host. It checks signatures with [@ever-co/app-token](https://github.com/ever-co/primitives/tree/develop/packages/app-token) and Web Crypto.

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

An `AppError` includes `code`, `status`, `help`, `retryable`, and the request ID and gateway home URL when available as `requestId` and `fixUrl`.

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
