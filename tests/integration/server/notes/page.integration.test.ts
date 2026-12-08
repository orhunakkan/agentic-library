import { afterAll, describe, expect } from 'vitest'
import { refFor } from '~/server/books/ref'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import type { NewNoteLink } from '~/server/notes/links'
import {
  loadNewNote,
  loadNoteEditor,
  loadNotesList,
  newNoteInput,
  newNoteState,
  noteEditorState,
  noteIdInput,
} from '~/server/notes/page'
import { createNote, setNotesPageColor } from '~/server/notes/store'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { setAiModel } from '~/server/users'
import { privateBookSlug } from '~/shared/content/book-slug'
import type { NotePage } from '~/shared/notes/format'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'
const NOWHERE = '6f1c0000-0000-4000-8000-000000000000'
const PAGE: NotePage = { version: 1, strokes: [{ tool: 'pen', color: 'red', width: 'bold', points: [5, 6, 70] }] }
/** A highlight's passage found in no book, so its place is missing however the book's pages are. */
const LINK: NewNoteLink = {
  kind: 'passage',
  highlightId: null,
  chapter: 'chapter-1',
  page: 1,
  start: 0,
  end: 23,
  exact: 'Words in no book at all',
  prefix: '',
  suffix: '',
}

let users = 0
async function signedIn() {
  const user = await testUser(db(), `opener-${++users}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, request: new Request(`${origin}/account/notes`, { headers: { cookie: `${cookieName}=${token}` } }) }
}

const signedOut = () => new Request(`${origin}/account/notes`)

describe('the note editor pages', () => {
  it('open a stored note with every page, in order, and the account’s page colour', async () => {
    const { user, request } = await signedIn()
    const pages = [
      { id: crypto.randomUUID(), page: PAGE },
      { id: crypto.randomUUID(), page: { version: 1 as const, strokes: [] } },
    ]
    const created = await createNote(db(), user.id, { id: null, title: 'Ideas', pages })
    if (typeof created === 'string' || 'linked' in created) throw new Error(JSON.stringify(created))
    await setNotesPageColor(db(), user.id, 'dark')
    expect(await noteEditorState(request, created.id)).toEqual({
      kind: 'note',
      pageColor: 'dark',
      aiProvider: 'anthropic',
      note: {
        id: created.id,
        title: 'Ideas',
        pages,
        revision: 1,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
        link: null,
        texts: [],
      },
    })
  })

  it('open a note with the text read from its pages, in page order, each saying whether it is current', async () => {
    const { user, request } = await signedIn()
    const pages = [
      { id: crypto.randomUUID(), page: PAGE },
      { id: crypto.randomUUID(), page: { version: 1 as const, strokes: [] } },
      { id: crypto.randomUUID(), page: PAGE },
    ]
    const created = await createNote(db(), user.id, { id: null, title: null, pages })
    if (typeof created === 'string' || 'linked' in created) throw new Error(JSON.stringify(created))
    const [first, , third] = pages
    await raw`
      insert into note_page_texts (page_id, text, page_md5, model, read_at)
      select id, 'Third', md5(page::text), 'gpt-6-luna', '2026-12-08T10:00:00Z' from note_pages where id = ${third?.id ?? ''}`
    await raw`
      insert into note_page_texts (page_id, text, page_md5, model, read_at)
      values (${first?.id ?? ''}, 'First', ${'0'.repeat(32)}, 'claude-haiku-5-5', '2026-12-08T09:00:00Z')`
    expect(await noteEditorState(request, created.id)).toMatchObject({
      note: {
        texts: [
          {
            pageId: first?.id,
            text: 'First',
            model: 'claude-haiku-5-5',
            readAt: '2026-12-08T09:00:00.000Z',
            current: false,
          },
          { pageId: third?.id, text: 'Third', model: 'gpt-6-luna', readAt: '2026-12-08T10:00:00.000Z', current: true },
        ],
      },
    })
  })

  it('open an attached note with its book and its place in it as the book’s pages are now', async () => {
    const { user, request } = await signedIn()
    const created = await createNote(db(), user.id, {
      id: null,
      title: null,
      pages: [{ id: crypto.randomUUID(), page: PAGE }],
      link: { book: refFor('pride-and-prejudice'), row: { ...LINK, chapter: 'chapter-6', page: 2 } },
    })
    if (typeof created === 'string' || 'linked' in created) throw new Error(JSON.stringify(created))
    const state = await noteEditorState(request, created.id)
    expect(state).toMatchObject({
      note: {
        link: {
          noteId: created.id,
          title: null,
          revision: 1,
          book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
          kind: 'passage',
          passage: 'Words in no book at all',
          status: 'missing',
          place: null,
        },
      },
    })
  })

  it('open a note attached to a book no longer in the library, whose place can’t be found', async () => {
    const { user, request } = await signedIn()
    const created = await createNote(db(), user.id, {
      id: null,
      title: 'Orphan',
      pages: [{ id: crypto.randomUUID(), page: PAGE }],
      link: { book: refFor('gone-from-the-library'), row: LINK },
    })
    if (typeof created === 'string' || 'linked' in created) throw new Error(JSON.stringify(created))
    expect(await noteEditorState(request, created.id)).toMatchObject({
      note: {
        link: {
          book: { slug: 'gone-from-the-library', title: 'A book no longer in the library' },
          status: 'missing',
          place: null,
        },
      },
    })
  })

  it('say whose model the reader’s Ask choice is, which reads the note’s handwriting', async () => {
    const { user, request } = await signedIn()
    const created = await createNote(db(), user.id, {
      id: null,
      title: null,
      pages: [{ id: crypto.randomUUID(), page: PAGE }],
    })
    if (typeof created === 'string' || 'linked' in created) throw new Error(JSON.stringify(created))
    await setAiModel(db(), user.id, 'gpt-6-luna')
    expect(await noteEditorState(request, created.id)).toMatchObject({ aiProvider: 'openai' })
    await setAiModel(db(), user.id, 'compatible')
    expect(await newNoteState(request)).toMatchObject({ aiProvider: 'compatible' })
  })

  it('open a note with no page yet, made by the release before pages, with no pages', async () => {
    const { user, request } = await signedIn()
    const [made] = await raw<{ id: string }[]>`insert into notes (user_id) values (${user.id}) returning id`
    const id = made?.id ?? ''
    expect(await noteEditorState(request, id)).toMatchObject({ note: { id, pages: [] } })
  })

  it("find no note that isn't the reader's, or isn't there", async () => {
    const owner = await signedIn()
    const stranger = await signedIn()
    const created = await createNote(db(), owner.user.id, {
      id: null,
      title: null,
      pages: [{ id: crypto.randomUUID(), page: PAGE }],
    })
    if (typeof created === 'string' || 'linked' in created) throw new Error(JSON.stringify(created))
    expect(await noteEditorState(stranger.request, created.id)).toEqual({ kind: 'not_found' })
    expect(await noteEditorState(owner.request, NOWHERE)).toEqual({ kind: 'not_found' })
    expect(await noteEditorState(owner.request, 'not-a-uuid')).toEqual({ kind: 'not_found' })
  })

  it('open a new note in the account’s page colour, Auto until one is chosen', async () => {
    const { user, request } = await signedIn()
    expect(await newNoteState(request)).toEqual({ kind: 'new', pageColor: 'auto', book: null, aiProvider: 'anthropic' })
    await setNotesPageColor(db(), user.id, 'light')
    expect(await newNoteState(request)).toEqual({
      kind: 'new',
      pageColor: 'light',
      book: null,
      aiProvider: 'anthropic',
    })
  })

  it('open a new note on a book with the book’s title, and on a book the reader can’t open with none', async () => {
    const { request } = await signedIn()
    expect(await newNoteState(request, 'pride-and-prejudice')).toEqual({
      kind: 'new',
      pageColor: 'auto',
      book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
      aiProvider: 'anthropic',
    })
    expect(await newNoteState(request, 'no-such-book')).toMatchObject({ book: null })
    expect(await newNoteState(request, privateBookSlug(NOWHERE))).toMatchObject({ book: null })
    expect(await loadNewNote(request, 'pride-and-prejudice')).toMatchObject({ book: { title: 'Pride and Prejudice' } })
    expect(newNoteInput({ book: 'pride-and-prejudice' })).toEqual({ book: 'pride-and-prejudice' })
    expect(newNoteInput({ book: 'Not A Slug' })).toEqual({ book: null })
    expect(newNoteInput(undefined)).toEqual({ book: null })
  })

  it('say when the visitor is signed out', async () => {
    expect(await noteEditorState(signedOut(), NOWHERE)).toEqual({ kind: 'signed_out' })
    expect(await newNoteState(signedOut())).toEqual({ kind: 'signed_out' })
  })

  it('load the editor, or send a signed-out visitor to sign in and back, or answer not found', async () => {
    const { user, request } = await signedIn()
    const created = await createNote(db(), user.id, {
      id: null,
      title: null,
      pages: [{ id: crypto.randomUUID(), page: PAGE }],
    })
    if (typeof created === 'string' || 'linked' in created) throw new Error(JSON.stringify(created))
    expect(await loadNoteEditor(request, created.id)).toMatchObject({ kind: 'note', note: { id: created.id } })
    expect(await loadNewNote(request)).toEqual({ kind: 'new', pageColor: 'auto', book: null, aiProvider: 'anthropic' })
    await expect(loadNoteEditor(request, NOWHERE)).rejects.toMatchObject({ isNotFound: true })
    await expect(loadNoteEditor(signedOut(), created.id)).rejects.toMatchObject({
      options: { href: `/login?next=${encodeURIComponent(`/account/notes/${created.id}`)}` },
    })
    await expect(loadNewNote(signedOut())).rejects.toMatchObject({
      options: { href: `/login?next=${encodeURIComponent('/account/notes/new')}` },
    })
  })

  it("read the loader's input as a note id, or an empty one for anything else", () => {
    expect(noteIdInput({ id: NOWHERE })).toEqual({ id: NOWHERE })
    expect(noteIdInput({ id: 7 })).toEqual({ id: '' })
    expect(noteIdInput(null)).toEqual({ id: '' })
  })

  it('list the reader’s notes newest-updated first, without their pages, in the account’s page colour', async () => {
    const { user, request } = await signedIn()
    const other = await signedIn()
    const older = await createNote(db(), user.id, {
      id: null,
      title: 'Older',
      pages: [{ id: crypto.randomUUID(), page: PAGE }],
    })
    const newer = await createNote(db(), user.id, {
      id: null,
      title: null,
      pages: [
        { id: crypto.randomUUID(), page: PAGE },
        { id: crypto.randomUUID(), page: PAGE },
      ],
      link: { book: refFor('pride-and-prejudice'), row: LINK },
    })
    await createNote(db(), other.user.id, {
      id: null,
      title: 'Not mine',
      pages: [{ id: crypto.randomUUID(), page: PAGE }],
      link: { book: refFor('pride-and-prejudice'), row: LINK },
    })
    if (typeof older === 'string' || 'linked' in older || typeof newer === 'string' || 'linked' in newer)
      throw new Error('not made')
    await raw`update notes set updated_at = now() - interval '1 hour' where id = ${older.id}`
    await setNotesPageColor(db(), user.id, 'dark')
    expect(await loadNotesList(request)).toEqual({
      kind: 'list',
      pageColor: 'dark',
      q: null,
      total: 2,
      notes: [
        {
          id: newer.id,
          title: null,
          revision: 1,
          pageCount: 2,
          createdAt: expect.any(String),
          updatedAt: expect.any(String),
          book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
        },
        {
          id: older.id,
          title: 'Older',
          revision: 1,
          pageCount: 1,
          createdAt: expect.any(String),
          updatedAt: expect.any(String),
          book: null,
        },
      ],
    })
    await expect(loadNotesList(signedOut())).rejects.toMatchObject({
      options: { href: `/login?next=${encodeURIComponent('/account/notes')}` },
    })
  })

  it('list only the notes whose title or read handwriting has every word, folding case and accents', async () => {
    const { user, request } = await signedIn()
    const made = async (title: string | null, texts: (string | null)[]) => {
      const pages = texts.map(() => ({ id: crypto.randomUUID(), page: PAGE }))
      const created = await createNote(db(), user.id, { id: null, title, pages })
      if (typeof created === 'string' || 'linked' in created) throw new Error(JSON.stringify(created))
      for (const [i, text] of texts.entries())
        if (text !== null)
          await raw`
            insert into note_page_texts (page_id, text, page_md5, model)
            values (${pages[i]?.id ?? ''}, ${text}, ${'0'.repeat(32)}, 'claude-haiku-5-5')`
      return created.id
    }
    const titled = await made('Café economics', [null])
    const written = await made(null, ['Intro', 'The SUPPLY curve\n- shifts right'])
    await made('Shopping', ['eggs, milk'])
    const other = await signedIn()
    await createNote(db(), other.user.id, {
      id: null,
      title: 'Supply',
      pages: [{ id: crypto.randomUUID(), page: PAGE }],
    })

    const ids = async (q: string | null) => {
      const list = await loadNotesList(request, q)
      return { ids: list.notes.map((note) => note.id), total: list.total, q: list.q }
    }
    expect(await ids('cafe')).toEqual({ ids: [titled], total: 3, q: 'cafe' })
    expect(await ids('supply shifts')).toEqual({ ids: [written], total: 3, q: 'supply shifts' })
    expect(await ids('supply eggs')).toEqual({ ids: [], total: 3, q: 'supply eggs' })
    expect((await ids(null)).ids).toHaveLength(3)
  })
})
