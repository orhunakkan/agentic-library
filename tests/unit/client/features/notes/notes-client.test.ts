import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import {
  createNote,
  deleteNote,
  readNote,
  renameNote,
  saveNotePage,
  setNotesPageColor,
} from '~/client/features/notes/notes-client'
import type { NotePage } from '~/shared/notes/format'

const ID = '6f1c0000-0000-4000-8000-000000000000'
const PAGE: NotePage = { version: 1, strokes: [{ tool: 'pen', color: 'ink', width: 'fine', points: [1, 2, 3] }] }

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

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
  it('creates a note from its first page and answers its id and revision, and whether it existed already', async () => {
    fetchSpy.mockResolvedValueOnce(json(201, { id: ID, revision: 1, existed: false }))
    expect(await createNote({ id: ID, page: PAGE })).toEqual({
      ok: true,
      value: { id: ID, revision: 1, existed: false },
    })
    expect(sent()).toEqual({ method: 'POST', path: '/account/notes', body: { id: ID, page: PAGE } })
    fetchSpy.mockResolvedValueOnce(json(200, { id: ID, revision: 3, existed: true }))
    expect(await createNote({ id: ID, page: PAGE })).toEqual({
      ok: true,
      value: { id: ID, revision: 3, existed: true },
    })
  })

  it('saves a page on its revision and answers the new one', async () => {
    fetchSpy.mockResolvedValue(json(200, { revision: 4 }))
    expect(await saveNotePage(ID, PAGE, 3)).toEqual({ ok: true, value: { revision: 4 } })
    expect(sent()).toEqual({ method: 'POST', path: `/account/notes/${ID}`, body: { page: PAGE, revision: 3 } })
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

  it("reads a note's page, checking every part of the answer", async () => {
    const answer = { title: null, page: PAGE, revision: 3, updatedAt: '2026-11-30T10:00:00.000Z' }
    fetchSpy.mockResolvedValue(json(200, answer))
    expect(await readNote(ID)).toEqual({ ok: true, value: answer })
    expect(sent()).toEqual({ method: 'GET', path: `/account/notes/${ID}/page`, body: undefined })
  })

  it("refuses an answer that isn't what was asked for, as a failure", async () => {
    fetchSpy.mockResolvedValueOnce(json(200, { title: null, page: { version: 9 }, revision: 3, updatedAt: 'x' }))
    expect(await readNote(ID)).toEqual({ ok: false, problem: 'failed' })
    fetchSpy.mockResolvedValueOnce(json(200, { title: 5, page: PAGE, revision: 3, updatedAt: 'x' }))
    expect(await readNote(ID)).toEqual({ ok: false, problem: 'failed' })
    fetchSpy.mockResolvedValueOnce(json(201, { id: 7, revision: 1, existed: false }))
    expect(await createNote({ page: PAGE })).toEqual({ ok: false, problem: 'failed' })
    fetchSpy.mockResolvedValueOnce(json(201, { id: ID, revision: 1 }))
    expect(await createNote({ page: PAGE })).toEqual({ ok: false, problem: 'failed' })
    fetchSpy.mockResolvedValueOnce(json(200, { revision: '4' }))
    expect(await saveNotePage(ID, PAGE, 3)).toEqual({ ok: false, problem: 'failed' })
    fetchSpy.mockResolvedValueOnce(new Response('<html>', { status: 200 }))
    expect(await saveNotePage(ID, PAGE, 3)).toEqual({ ok: false, problem: 'failed' })
    fetchSpy.mockResolvedValueOnce(json(200, []))
    expect(await renameNote(ID, 'x')).toEqual({ ok: false, problem: 'failed' })
  })

  it('reads a refusal as its problem, a code it does not know as a failure, and no answer as offline', async () => {
    fetchSpy.mockResolvedValueOnce(json(409, { error: 'conflict' }))
    expect(await saveNotePage(ID, PAGE, 3)).toEqual({ ok: false, problem: 'conflict' })
    fetchSpy.mockResolvedValueOnce(json(409, { error: 'quota', max: 1000 }))
    expect(await createNote({ page: PAGE })).toEqual({ ok: false, problem: 'quota' })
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
