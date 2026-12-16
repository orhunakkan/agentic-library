import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import {
  attachNote,
  createNote,
  deleteNote,
  readNote,
  renameNote,
  saveNotePage,
  setNotePages,
  setNotesPageColor,
  unlinkNote,
} from '~/client/features/notes/notes-client'
import type { NotePage } from '~/shared/notes/format'
import { json } from '../../../../support/client/answers'

const ID = '6f1c0000-0000-4000-8000-000000000000'
const P1 = '6f1c0000-0000-4000-8000-000000000001'
const P2 = '6f1c0000-0000-4000-8000-000000000002'
const PAGE: NotePage = { version: 1, strokes: [{ tool: 'pen', color: 'ink', width: 'fine', points: [1, 2, 3] }] }

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('No answer was set up'))
})

/** The method, path and parsed body of the one request sent. */
function sent() {
  const [path, init] = fetchSpy.mock.calls[0] ?? []
  return { method: init?.method ?? 'GET', path, body: init?.body ? JSON.parse(String(init.body)) : undefined }
}

describe('the notes client', () => {
  it('creates a note from its pages and answers its id and revision, and whether it existed already', async () => {
    const pages = [
      { id: P1, page: PAGE },
      { id: P2, page: { version: 1 as const, strokes: [] } },
    ]
    fetchSpy.mockResolvedValueOnce(json(201, { id: ID, revision: 1, existed: false }))
    expect(await createNote({ id: ID, pages })).toEqual({
      ok: true,
      value: { id: ID, revision: 1, existed: false },
    })
    expect(sent()).toEqual({ method: 'POST', path: '/account/notes', body: { id: ID, pages } })
    fetchSpy.mockResolvedValueOnce(json(200, { id: ID, revision: 3, existed: true }))
    expect(await createNote({ id: ID, pages })).toEqual({
      ok: true,
      value: { id: ID, revision: 3, existed: true },
    })
  })

  it('sends where to attach a new note, and reads a highlight that has a note already with that note’s id', async () => {
    const pages = [{ id: P1, page: PAGE }]
    const link = { book: 'pride-and-prejudice', highlight: P2 }
    fetchSpy.mockResolvedValueOnce(json(409, { error: 'linked', noteId: ID }))
    expect(await createNote({ pages, link })).toEqual({ ok: false, problem: 'linked', noteId: ID })
    expect(sent().body).toEqual({ pages, link })
    fetchSpy.mockResolvedValueOnce(json(409, { error: 'linked' }))
    expect(await createNote({ pages, link })).toEqual({ ok: false, problem: 'failed' })
  })

  it('attaches a note there is, and names the note a highlight has already', async () => {
    const link = { book: 'pride-and-prejudice', highlight: P2 }
    fetchSpy.mockResolvedValueOnce(json(200, { revision: 2 }))
    expect(await attachNote(ID, link)).toEqual({ ok: true, value: { revision: 2 } })
    expect(sent()).toEqual({ method: 'POST', path: `/account/notes/${ID}`, body: { link } })
    fetchSpy.mockResolvedValueOnce(json(409, { error: 'linked', noteId: P1 }))
    expect(await attachNote(ID, link)).toEqual({ ok: false, problem: 'linked', noteId: P1 })
  })

  it('detaches a note, and answers its revision', async () => {
    fetchSpy.mockResolvedValue(json(200, { revision: 2 }))
    expect(await unlinkNote(ID)).toEqual({ ok: true, value: { revision: 2 } })
    expect(sent()).toEqual({ method: 'POST', path: `/account/notes/${ID}`, body: { link: null } })
  })

  it('saves one page by its id on the revision, and answers the new one', async () => {
    fetchSpy.mockResolvedValue(json(200, { revision: 4 }))
    expect(await saveNotePage(ID, P2, PAGE, 3)).toEqual({ ok: true, value: { revision: 4 } })
    expect(sent()).toEqual({
      method: 'POST',
      path: `/account/notes/${ID}`,
      body: { pageId: P2, page: PAGE, revision: 3 },
    })
  })

  it('sets the page list on the revision, and answers the new one', async () => {
    fetchSpy.mockResolvedValue(json(200, { revision: 5 }))
    expect(await setNotePages(ID, [P2, P1], 4)).toEqual({ ok: true, value: { revision: 5 } })
    expect(sent()).toEqual({ method: 'POST', path: `/account/notes/${ID}`, body: { pages: [P2, P1], revision: 4 } })
  })

  it('renames a note, or clears its title with null', async () => {
    fetchSpy.mockResolvedValue(json(200, { revision: 2 }))
    expect(await renameNote(ID, null)).toEqual({ ok: true, value: { revision: 2 } })
    expect(sent().body).toEqual({ title: null })
  })

  it('deletes a note and sets the page colour, each answered with no content', async () => {
    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 204 }))
    expect(await deleteNote(ID)).toEqual({ ok: true, value: true })
    expect(sent()).toEqual({ method: 'POST', path: `/account/notes/${ID}/delete`, body: undefined })
    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 204 }))
    expect(await setNotesPageColor('dark')).toEqual({ ok: true, value: true })
    expect(fetchSpy.mock.calls[1]?.[0]).toBe('/account/notes/page-color')
  })

  it("reads a note's pages, checking every part of the answer", async () => {
    const pages = [
      { id: P1, page: PAGE },
      { id: P2, page: { version: 1, strokes: [] } },
    ]
    const answer = { title: null, pages, revision: 3, updatedAt: '2026-11-30T10:00:00.000Z' }
    fetchSpy.mockResolvedValue(json(200, answer))
    expect(await readNote(ID)).toEqual({ ok: true, value: answer })
    expect(sent()).toEqual({ method: 'GET', path: `/account/notes/${ID}/page`, body: undefined })
  })

  it("reads a note's first page alone when asked", async () => {
    const answer = { title: 'Ideas', pages: [{ id: P1, page: PAGE }], revision: 3, updatedAt: '2026-11-30T10:00:00Z' }
    fetchSpy.mockResolvedValue(json(200, answer))
    expect(await readNote(ID, { first: true })).toEqual({ ok: true, value: answer })
    expect(sent().path).toBe(`/account/notes/${ID}/page?first`)
  })

  it("refuses an answer that isn't what was asked for, as a failure", async () => {
    const answer = (pages: unknown, title: unknown = null) => json(200, { title, pages, revision: 3, updatedAt: 'x' })
    for (const pages of [
      [{ id: P1, page: { version: 9 } }],
      [{ id: 7, page: PAGE }],
      [{ page: PAGE }],
      [PAGE],
      { id: P1, page: PAGE },
    ]) {
      fetchSpy.mockResolvedValueOnce(answer(pages))
      expect(await readNote(ID), JSON.stringify(pages)).toEqual({ ok: false, problem: 'failed' })
    }
    fetchSpy.mockResolvedValueOnce(answer([{ id: P1, page: PAGE }], 5))
    expect(await readNote(ID)).toEqual({ ok: false, problem: 'failed' })
    const pages = [{ id: P1, page: PAGE }]
    fetchSpy.mockResolvedValueOnce(json(201, { id: 7, revision: 1, existed: false }))
    expect(await createNote({ pages })).toEqual({ ok: false, problem: 'failed' })
    fetchSpy.mockResolvedValueOnce(json(201, { id: ID, revision: 1 }))
    expect(await createNote({ pages })).toEqual({ ok: false, problem: 'failed' })
    fetchSpy.mockResolvedValueOnce(json(200, { revision: '4' }))
    expect(await saveNotePage(ID, P1, PAGE, 3)).toEqual({ ok: false, problem: 'failed' })
    fetchSpy.mockResolvedValueOnce(new Response('<html>', { status: 200 }))
    expect(await saveNotePage(ID, P1, PAGE, 3)).toEqual({ ok: false, problem: 'failed' })
    fetchSpy.mockResolvedValueOnce(json(200, {}))
    expect(await setNotePages(ID, [P1], 3)).toEqual({ ok: false, problem: 'failed' })
    fetchSpy.mockResolvedValueOnce(json(200, []))
    expect(await renameNote(ID, 'x')).toEqual({ ok: false, problem: 'failed' })
  })

  it("reads a refusal past the account's pages as a problem of its own", async () => {
    fetchSpy.mockResolvedValueOnce(json(409, { error: 'quota', scope: 'pages', max: 2000 }))
    expect(await setNotePages(ID, [P1, P2], 3)).toEqual({ ok: false, problem: 'page_quota' })
    fetchSpy.mockResolvedValueOnce(json(409, { error: 'quota', scope: 'pages', max: 2000 }))
    expect(await createNote({ pages: [{ id: P1, page: PAGE }] })).toEqual({ ok: false, problem: 'page_quota' })
  })

  it('reads a refusal as its problem, a code it does not know as a failure, and no answer as offline', async () => {
    fetchSpy.mockResolvedValueOnce(json(409, { error: 'conflict' }))
    expect(await saveNotePage(ID, P1, PAGE, 3)).toEqual({ ok: false, problem: 'conflict' })
    fetchSpy.mockResolvedValueOnce(json(409, { error: 'quota', scope: 'notes', max: 1000 }))
    expect(await createNote({ pages: [{ id: P1, page: PAGE }] })).toEqual({ ok: false, problem: 'quota' })
    fetchSpy.mockResolvedValueOnce(json(429, { error: 'limited', retryAt: '2026-11-30T10:00:00.000Z' }))
    expect(await renameNote(ID, 'x')).toEqual({ ok: false, problem: 'limited' })
    fetchSpy.mockResolvedValueOnce(json(404, { error: 'not_found' }))
    expect(await deleteNote(ID)).toEqual({ ok: false, problem: 'not_found' })
    fetchSpy.mockResolvedValueOnce(json(400, { error: 'teapot' }))
    expect(await setNotesPageColor('light')).toEqual({ ok: false, problem: 'failed' })
    fetchSpy.mockResolvedValueOnce(new Response('Bad gateway', { status: 502 }))
    expect(await readNote(ID)).toEqual({ ok: false, problem: 'failed' })
    expect(await readNote(ID)).toEqual({ ok: false, problem: 'offline' })
  })
})
