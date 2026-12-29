# Test people and denied actions

Run `ever one dev` at the app root. Check the printed local address and the app’s health route. In a separate terminal, use `ever one dev people` to see the available test identities. Switch with `ever one dev as Visitor`, then try Ben and Ana. Check each declared role, group membership, an invalid request and the same behavior after restart. Stop the local process with Ctrl+C.

Unit tests can use the SDK’s in-memory test gateway. Each instance has its own signing key and serves only its own public key set. The production verification path still runs.

```ts
import { withApp } from '@ever-co/app-sdk'
import { createTestApp } from '@ever-co/app-sdk/testing'

const local = await createTestApp()
const worker = withApp(async (request, { app }) => {
  await app.requireRole(request, 'admin')
  return new Response('Allowed')
})

const visitor = await local.request('/admin')
const ben = await local.request('/admin', { sub: 'per_ben', roles: ['user'] })
const ana = await local.request('/admin', { sub: 'per_ana', roles: ['user', 'admin'] })
for (const [request, expected] of [[visitor, 403], [ben, 403], [ana, 200]] as const) {
  const response = await worker(request, local.env)
  if (response.status !== expected) throw new Error('Unexpected access decision')
}
```

Report which tests covered real gateway requests and which used a test binding. A successful local test grants no deployed access. See [identity and roles](identity.md).
