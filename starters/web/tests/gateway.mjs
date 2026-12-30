import assert from 'node:assert/strict'
import { request } from 'node:http'

assert.equal(process.env.EVER_ENVIRONMENT, 'local')
const app = new URL(process.env.EVER_APP_URL)
assert.ok(app.hostname.endsWith('.localhost'))
const who = process.argv[2]
assert.ok(['Ana', 'Ben', 'Visitor'].includes(who))

function call(path, status, method = 'GET', payload, origin = app.origin) {
  return new Promise((resolve, reject) => {
    const headers = { Host: app.host, Origin: origin, 'Content-Type': 'application/json' }
    const req = request({ host: '127.0.0.1', port: app.port, headers, method, path, timeout: 5000 }, res => {
      let body = ''
      res.setEncoding('utf8').on('data', chunk => body += chunk)
      res.on('end', () => {
        try {
          assert.equal(res.statusCode, status, method + ' ' + path + ' returned ' + res.statusCode)
          resolve(res.headers['content-type']?.includes('application/json') ? JSON.parse(body) : body)
        } catch (error) { reject(error) }
      })
    })
    req.on('timeout', () => req.destroy(new Error('Local worker timed out')))
    req.on('error', reject)
    req.end(JSON.stringify(payload))
  })
}

assert.match(await call('/', 200), /<main id="root">/)
assert.deepEqual(await call('/health', 200), { ok: true })
const list = () => call('/api/notes', 200)
const board = await list()
assert.equal(board.writable, who === 'Ana')
assert.equal(Boolean(board.reader), who !== 'Visitor')
assert.deepEqual(board.notes, [])
const input = { title: 'New idea', body: "Let's use the green notebook." }
if (who === 'Ana') {
  await call('/api/examples', 200, 'POST', {})
  await call('/api/examples', 200, 'POST', {})
  assert.equal((await list()).notes.length, 3)
  await call('/api/notes', 400, 'POST', { title: 'Empty', body: '' })
  const { id } = await call('/api/notes', 201, 'POST', input)
  const updated = { title: 'A better idea', body: 'Try a blue notebook.', revision: 1 }
  await call('/api/notes/' + id, 200, 'PUT', updated)
  await call('/api/notes/' + id, 409, 'PUT', { ...updated, title: 'Stale' })
  const saved = (await list()).notes.find(note => note.id === id)
  assert.equal(saved.revision, 2)
  assert.equal(saved.title, updated.title)
  assert.equal(saved.body, updated.body)
} else {
  await call('/api/notes', 403, 'POST', input)
  await call('/api/examples', 403, 'POST', {})
  await call('/api/notes/unknown', 403, 'PUT', { ...input, revision: 1 })
  assert.deepEqual((await list()).notes, [])
}
