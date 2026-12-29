# Identity and roles

Use `withApp` for a worker entry point or `createApp(env)` in an existing handler. A verified identity belongs to one app and environment. The SDK checks issuer, audience, signature and time using the gateway’s private binding. Reject a missing or invalid identity. A valid visitor on a public route has kind `nobody` and no roles.

Require the exact role for every protected action. When an action is personal, also check the caller’s kind. Look records up by workspace, subject and record ID. Treat request fields, display names and email addresses as input, never as proof of identity or ownership.

This example checks the role on a signed request and enforces the personal-action rule.

```ts
import { createApp } from '@ever-co/app-sdk'
import { createTestApp } from '@ever-co/app-sdk/testing'

const local = await createTestApp()
const app = createApp(local.env)
const request = await local.request('/edit', { sub: 'per_reader', roles: ['editor'] })
const editor = await app.requireRole(request, 'editor')
if (editor.kind !== 'person' || editor.sub !== 'per_reader') throw new Error('Expected the editor')
```

Try the same action as a [visitor and an ordinary user](testing.md).
