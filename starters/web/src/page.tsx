import { createSignal, For, Show } from 'solid-js'
import { render } from '@solidjs/web'
import type { Board, Note } from './notes.ts'
import './ever-app.css'

const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
const fresh: Note = { id: '', title: '', body: '', updated: 0, revision: 0 }

function Stamp() {
  return <svg class="stamp" aria-hidden="true" width="32" height="36" viewBox="0 0 32 36">
    <rect x="3" y="2" width="26" height="32" rx="4" fill="currentColor" />
    <path d="M8 3v30M12 9h12m-12 4h8" stroke="var(--paper)" stroke-width="1.5"/>
    <path d="M18 22h6v14l-3-3-3 3z" fill="#e87543"/>
  </svg>
}

function Sprig() {
  return <svg class="sprig" aria-hidden="true" viewBox="0 0 180 140" width="180" height="140">
    <path fill="var(--leaf)" d="M87 116Q47 107 41 80q32 1 46 36M93 99q35-38 62-27-15 28-62 27M96 82Q56 74 52 42q33 7 44 40M104 60q13-31 45-31-9 24-45 31M103 62Q78 33 94 9q20 17 9 53"/>
    <path d="M79 134Q111 65 100 29m-7 69 44-21M87 116 55 91m42-10L66 55m37 5 34-24" fill="none" stroke="var(--ink)" stroke-width="2" stroke-linecap="round"/>
    <circle cx="42" cy="27" r="13" fill="#e87543"/>
  </svg>
}

function Notebook() {
  const [board, setBoard] = createSignal<Board>()
  const [selected, select] = createSignal('')
  const [draft, edit] = createSignal<Note>()
  const [saving, busy] = createSignal(false)
  const [error, fail] = createSignal('')
  const active = () => board()?.notes.find(note => note.id === selected())
  const local = () => board()?.local
  const writable = () => board()?.writable

  async function load(id?: string) {
    fail('')
    try {
      const response = await fetch('/api/notes', { cache: 'no-store' })
      if (!response.ok) throw new Error()
      const data: Board = await response.json()
      setBoard(data)
      select(data.notes.find(note => note.id === id)?.id ?? data.notes[0]?.id ?? '')
    } catch {
      fail('Cannot open this notebook. Check the connection and reload.')
    }
  }

  async function write(path: string, method: string, input: object) {
    if (saving()) return
    busy(true)
    fail('')
    try {
      const response = await fetch(path, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input)
      })
      if (response.status === 409) {
        fail('Someone edited this note. Copy your changes before reloading the latest version.')
        return
      }
      if (!response.ok) throw new Error()
      const result = await response.json()
      edit(undefined)
      await load(result.id)
    } catch {
      fail('Could not save your changes. Check your access and try again.')
    } finally { busy(false) }
  }

  function save(event: SubmitEvent) {
    event.preventDefault()
    const note = draft()
    if (!note || !note.title.trim() || !note.body.trim()) {
      fail('Enter a title and a note.')
      return
    }
    const path = note.id ? '/api/notes/' + encodeURIComponent(note.id) : '/api/notes'
    void write(path, note.id ? 'PUT' : 'POST', note)
  }

  void load()
  return <>
    <header>
      <h1><Stamp/>{document.title}</h1>
      <Show when={board()}>{data =>
        <div class="person">
          <strong>{data().reader ?? 'Visitor'}</strong>
          <span>{writable() ? 'Editor' : 'Read only'}</span>
        </div>}
      </Show>
    </header>
    <Show when={error()}><p class="error" role="alert">{error()}</p></Show>
    <Show when={board()} fallback={<p role="status">Opening notebook…</p>}>
      <Show when={board()?.notes.length || draft()} fallback={
        <section class="welcome">
          <Sprig/>
          <Show when={board()?.reader} fallback={<>
            <h2>Open your notebook</h2>
            <Show when={local()} fallback={<p>Sign in with a reader or editor role to see your notes.</p>}>
              <p>To try editing, run this command in another terminal in the App folder, then refresh this page.</p>
              <code>ever one dev as Ana</code>
            </Show>
          </>}>
            <h2>A fresh page</h2>
            <Show when={writable()} fallback={<p>No notes yet. Check back after an editor adds one.</p>}>
              <p>Write your first note or try the notebook with a few examples.</p>
              <div class="buttons">
                <button class="primary" disabled={saving()} onClick={() => edit(fresh)}>New note</button>
                <Show when={local()}><button disabled={saving()} onClick={() => void write('/api/examples', 'POST', {})}>Add examples</button></Show>
              </div>
            </Show>
          </Show>
        </section>}>
        <section class="desk">
          <nav aria-label="Notes">
            <div class="bar"><h2>Notes</h2>
              <Show when={writable()}><button class="primary" disabled={!!draft()} onClick={() => edit(fresh)}>New note</button></Show>
            </div>
            <select class="picker" aria-label="Choose a note" disabled={!!draft() || !board()?.notes.length}
                    onChange={event => select(event.currentTarget.value)}>
              <For each={board()?.notes}>{note =>
                <option value={note.id} selected={note.id === selected()}>{note.title}</option>}
              </For>
            </select>
            <div class="items">
              <For each={board()?.notes}>{note =>
                <button class="item" aria-current={note.id === selected() ? 'true' : undefined}
                        disabled={!!draft()} onClick={() => select(note.id)}>
                  <strong>{note.title}</strong><span>{note.body}</span>
                </button>}
              </For>
            </div>
          </nav>
          <article>
            <Show when={draft()} fallback={
              <Show when={active()}>{note => <>
                <div class="bar"><span>Updated {date.format(note().updated)}</span>
                  <Show when={writable()}><button onClick={() => edit(note())}>Edit note</button></Show>
                </div>
                <h2>{note().title}</h2><p>{note().body}</p>
              </>}</Show>}>
              {note => <form onSubmit={save}>
                <label>Title<input required maxlength={80} value={note().title}
                  onInput={e => edit({ ...note(), title: e.currentTarget.value })}/></label>
                <label>Note<textarea required maxlength={4000} rows={10} value={note().body}
                  onInput={e => edit({ ...note(), body: e.currentTarget.value })}/></label>
                <div class="buttons">
                  <button class="primary" type="submit" disabled={saving()}>{saving() ? 'Saving…' : 'Save note'}</button>
                  <button type="button" disabled={saving()} onClick={() => { edit(undefined); fail('') }}>Cancel</button>
                </div>
              </form>}
            </Show>
          </article>
        </section>
      </Show>
    </Show>
  </>
}

render(() => <Notebook/>, document.getElementById('root')!)
