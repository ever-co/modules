import { AppError, createApp, type AppBindings } from '@ever-co/app-sdk'
import { Hono } from 'hono'
import { examples, noteText, type Board, type Note } from './notes.ts'

type Statement = {
  bind(...args: (string | number)[]): Statement
  all(): Promise<{ results: Note[] }>
  run(): Promise<{ meta: { changes: number } }>
}
interface Bindings extends AppBindings {
  DB: { prepare(query: string): Statement, batch(statements: Statement[]): Promise<unknown> }
}

const api = new Hono<{ Bindings: Bindings }>()
api.onError((error, ctx) =>
  error instanceof AppError ? error.toResponse() : ctx.json({ error: 'Could not load notes.' }, 500))
api.get('/health', ctx => ctx.json({ ok: true }))

api.get('/api/notes', async ctx => {
  const app = createApp(ctx.env)
  const person = await app.identity(ctx.req.raw)
  const writable = person.roles.includes('admin')
  const allowed = person.kind === 'person' && (writable || person.roles.includes('user'))
  const notes = allowed
    ? (await ctx.env.DB.prepare('SELECT id, title, body, revision, updated FROM notes ORDER BY updated DESC, id LIMIT 100').all()).results
    : []
  const reader = allowed ? person.name ?? person.sub : null
  ctx.header('Cache-Control', 'no-store')
  return ctx.json({ reader, writable: allowed && writable, local: app.config.local, notes } satisfies Board)
})

api.use('/api/*', async (ctx, next) => {
  if (ctx.req.method === 'GET') return ctx.notFound()
  await createApp(ctx.env).requireRole(ctx.req.raw, 'admin')
  if (ctx.req.header('Origin') !== new URL(ctx.env.EVER_APP_URL).origin ||
      ctx.req.header('Content-Type') !== 'application/json') {
    return ctx.json({ error: 'Send JSON from this App.' }, 403)
  }
  await next()
})

api.post('/api/examples', async ctx => {
  if (ctx.env.EVER_ENVIRONMENT !== 'local') return ctx.notFound()
  const add = ctx.env.DB.prepare('INSERT OR IGNORE INTO notes(id, title, body, updated) VALUES (?1, ?2, ?3, ?4)')
  const now = Date.now()
  await ctx.env.DB.batch(examples.map(([title, body], i) => add.bind('example-' + i, title, body, now + i)))
  return ctx.json({ ok: true })
})

api.post('/api/notes', async ctx => {
  const input = await ctx.req.json().catch(() => null)
  const note = noteText(input)
  if (!note) return ctx.json({ error: 'Check the title and note length.' }, 400)
  const { title, body } = note
  const id = crypto.randomUUID()
  await ctx.env.DB.prepare('INSERT INTO notes(id, title, body, updated) VALUES (?1, ?2, ?3, ?4)')
    .bind(id, title, body, Date.now()).run()
  return ctx.json({ id }, 201)
})

api.put('/api/notes/:id', async ctx => {
  const input = await ctx.req.json().catch(() => null)
  const note = noteText(input)
  const revision = input && typeof input === 'object' && 'revision' in input ? input.revision : null
  if (!note || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) return ctx.json({ error: 'Invalid note.' }, 400)
  const id = ctx.req.param('id')
  const result = await ctx.env.DB.prepare(
    'UPDATE notes SET title=?1, body=?2, updated=?3, revision=revision+1 WHERE id=?4 AND revision=?5'
  ).bind(note.title, note.body, Date.now(), id, revision).run()
  if (result.meta.changes !== 1) return ctx.json({ error: 'Reload the latest version before saving.' }, 409)
  return ctx.json({ id })
})

export default api
