# Services and limits

Declare the model class and a clear purpose in `spec.ai.classes`. Use `app.ai(request)` to make a call for the verified caller. Check the caller’s role first. List available classes with `models.list()`. An app still needs an appropriate grant on a hosted target.

In local development the echo service can answer for `chat`, `fast` and `reasoning`. It accepts at most 64 KiB of JSON and a final user text message. Use `stream: true` to return server-sent events directly. With a function definition and the separate word `#tool` in the text, the echo service can propose a [tool call](tools.md). It executes nothing.

The in-memory test gateway used below supplies keys only. This example checks how a worker handles a missing model service without a provider call.

```ts
import { withApp } from '@ever-co/app-sdk'
import { createTestApp } from '@ever-co/app-sdk/testing'

const answer = withApp(async (request, { app }) => {
  await app.requireRole(request, 'user')
  const ai = app.ai(request)
  return ai.chat.completions.create({
    model: 'chat',
    messages: [{ role: 'user', content: 'Hello' }],
    stream: true,
  })
})

const local = await createTestApp()
const request = await local.request('/ask', { sub: 'per_ben', roles: ['user'] })
const response = await answer(request, local.env)
if (response.status !== 503) throw new Error('Expected the missing service to be reported')
```

Handle `not_granted`, `approval_needed` and `limit_reached` explicitly. Stop and explain the missing permission or spending limit. Never switch providers or credentials on a refusal. If a stream breaks, report what reached the caller. Never replay it automatically. Local echo answers give no evidence of provider availability, billing or spending limits.
