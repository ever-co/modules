export type Note = { id: string, title: string, body: string, revision: number, updated: number }
export type Board = { reader: string | null, writable: boolean, local: boolean, notes: Note[] }

export function noteText(raw: unknown) {
  if (!raw || typeof raw !== 'object' || !('title' in raw) || !('body' in raw)) return null
  if (typeof raw.title !== 'string' || typeof raw.body !== 'string') return null
  const title = raw.title.trim()
  const body = raw.body.trim()
  if (!title || !body || title.length > 80 || body.length > 4000 || (title + body).includes('\0')) return null
  return { title, body }
}

export const examples = [
  ['Sample kit', 'Pack tracing paper, a soft pencil and a small ruler. Leave room for two extra notebooks.'],
  ['Saturday walk', 'Meet by the greenhouse at nine. Take the west path while the light is low, then follow the stream.'],
  ['The garden in June', 'The sweet peas have reached the top of the fence. We tied the taller stems with cotton thread.\n\nCheck the new seedlings by the kitchen door tomorrow.']
]
