import { afterAll, beforeEach, describe, expect } from 'vitest'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import {
  handleNoteChange,
  handleNoteCreate,
  handleNoteDelete,
  handleNoteRead,
  handleNotesPageColor,
} from '~/server/notes/actions'
import { resetPacing } from '~/server/notes/pacing'
import { getNotesPageColor } from '~/server/notes/store'
import { NOTE_SAVE_LIMIT } from '~/server/rate-limit'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import type { NotePage } from '~/shared/notes/format'
import {
  MAX_NOTE_PAGES_PER_USER,
  MAX_NOTES_PER_USER,
  MAX_PAGES_PER_NOTE,
  NOTE_REQUEST_MAX_BYTES,
} from '~/shared/notes/limits'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

beforeEach(resetPacing)

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'
const NOWHERE = '6f1c0000-0000-4000-8000-000000000000'

let users = 0
async function signedIn() {
  const user = await testUser(db(), `writer-${++users}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, cookie: `${cookieName}=${token}` }
}

const pageWith = (x: number): NotePage => ({
  version: 1,
  strokes: [{ tool: 'pen', color: 'ink', width: 'medium', points: [x, 10, 50, x + 5, 20, 60] }],
})

function request(method: 'GET' | 'POST', path: string, cookie: string | null, body?: unknown) {
  const headers: Record<string, string> = { origin, ...(cookie ? { cookie } : {}) }
  if (body !== undefined) headers['content-type'] = 'application/json'
  return new Request(`${origin}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
}

const create = (cookie: string | null, body: unknown = { page: pageWith(1) }) =>
  handleNoteCreate(request('POST', '/account/notes', cookie, body))
const read = (cookie: string | null, id: string) =>
  handleNoteRead(request('GET', `/account/notes/${id}/page`, cookie), id)
const change = (cookie: string | null, id: string, body: unknown) =>
  handleNoteChange(request('POST', `/account/notes/${id}`, cookie, body), id)
const remove = (cookie: string | null, id: string) =>
  handleNoteDelete(request('POST', `/account/notes/${id}/delete`, cookie), id)
const pageColor = (cookie: string | null, body: unknown) =>
  handleNotesPageColor(request('POST', '/account/notes/page-color', cookie, body))

const json = async (response: Response) => [response.status, await response.json()]

async function created(cookie: string, body?: unknown): Promise<{ id: string; revision: number }> {
  const response = await create(cookie, body)
  expect(response.status).toBe(201)
  return (await response.json()) as { id: string; revision: number }
}

describe('the notes endpoints', () => {
  it('create, read, save, rename and delete a note', async () => {
    const { cookie } = await signedIn()
    const note = await created(cookie, { page: pageWith(1), title: 'Sketches' })
    expect(note).toEqual({ id: expect.any(String), revision: 1, existed: false })

    const opened = await read(cookie, note.id)
    expect(opened.status).toBe(200)
    expect(opened.headers.get('cache-control')).toBe('private, no-store')
    expect(await opened.json()).toEqual({
      title: 'Sketches',
      page: pageWith(1),
      revision: 1,
      updatedAt: expect.any(String),
    })

    expect(await json(await change(cookie, note.id, { page: pageWith(2), revision: 1 }))).toEqual([
      200,
      { revision: 2 },
    ])
    expect(await json(await change(cookie, note.id, { title: 'Renamed' }))).toEqual([200, { revision: 2 }])
    expect(await (await read(cookie, note.id)).json()).toMatchObject({
      title: 'Renamed',
      page: pageWith(2),
      revision: 2,
    })
    expect(await json(await change(cookie, note.id, { title: '' }))).toEqual([200, { revision: 2 }])
    expect(await (await read(cookie, note.id)).json()).toMatchObject({ title: null })

    const deleted = await remove(cookie, note.id)
    expect(deleted.status).toBe(204)
    expect(await deleted.text()).toBe('')
    expect(await json(await read(cookie, note.id))).toEqual([404, { error: 'not_found' }])
  })

  it('answers the note it already made when a create with the same id comes again, and refuses another account’s id', async () => {
    const { cookie } = await signedIn()
    const other = await signedIn()
    const chosen = '6f1c0000-0000-4000-8000-0000000000c2'
    expect(await json(await create(cookie, { id: chosen, page: pageWith(1) }))).toEqual([
      201,
      { id: chosen, revision: 1, existed: false },
    ])
    expect(await json(await create(cookie, { id: chosen, page: pageWith(2) }))).toEqual([
      200,
      { id: chosen, revision: 1, existed: true },
    ])
    expect(await json(await create(other.cookie, { id: chosen, page: pageWith(3) }))).toEqual([
      409,
      { error: 'conflict' },
    ])
    expect(await raw`select 1 from notes`).toHaveLength(1)
  })

  it('refuses a save based on a stale revision with 409, and keeps the newer page', async () => {
    const { cookie } = await signedIn()
    const note = await created(cookie)
    await change(cookie, note.id, { page: pageWith(2), revision: 1 })
    expect(await json(await change(cookie, note.id, { page: pageWith(3), revision: 1 }))).toEqual([
      409,
      { error: 'conflict' },
    ])
    expect(await (await read(cookie, note.id)).json()).toMatchObject({ page: pageWith(2), revision: 2 })
  })

  it('refuses a note past 1,000 with 409 quota', async () => {
    const { user, cookie } = await signedIn()
    await raw`
      insert into notes (user_id, page)
      select ${user.id}, '{"version":1,"strokes":[]}'::jsonb from generate_series(1, ${MAX_NOTES_PER_USER})`
    expect(await json(await create(cookie))).toEqual([409, { error: 'quota', max: MAX_NOTES_PER_USER }])
  })

  it('refuses a note that would take the account past 2,000 pages with 409 quota', async () => {
    const { user, cookie } = await signedIn()
    const notes = await raw<{ id: string }[]>`
      insert into notes (user_id)
      select ${user.id} from generate_series(1, ${MAX_NOTE_PAGES_PER_USER / MAX_PAGES_PER_NOTE}) returning id`
    await raw`
      insert into note_pages (note_id, position, page)
      select note.id, n, '{"version":1,"strokes":[]}'::jsonb
      from unnest(${notes.map((note) => note.id)}::uuid[]) as note (id), generate_series(0, ${MAX_PAGES_PER_NOTE - 1}) n`
    expect(await json(await create(cookie))).toEqual([409, { error: 'quota', max: MAX_NOTE_PAGES_PER_USER }])
  })

  it('reads a note with no page yet, made by the release before pages, as blank, and answers 404 to its save', async () => {
    const { user, cookie } = await signedIn()
    const [made] = await raw<{ id: string }[]>`
      insert into notes (user_id, page) values (${user.id}, '{"version":1,"strokes":[]}'::jsonb) returning id`
    const id = made?.id ?? ''
    expect(await (await read(cookie, id)).json()).toMatchObject({ page: { version: 1, strokes: [] }, revision: 1 })
    expect(await json(await change(cookie, id, { page: pageWith(1), revision: 1 }))).toEqual([
      404,
      { error: 'not_found' },
    ])
  })

  it('refuses an invalid body with 400 and one over 4 MB with 413', async () => {
    const { cookie } = await signedIn()
    expect(await json(await create(cookie, { page: { version: 2, strokes: [] } }))).toEqual([400, { error: 'invalid' }])
    expect(await json(await create(cookie, 'not json'))).toEqual([400, { error: 'invalid' }])
    const note = await created(cookie)
    expect(await json(await change(cookie, note.id, { page: pageWith(1), revision: 'one' }))).toEqual([
      400,
      { error: 'invalid' },
    ])
    expect(await json(await change(cookie, note.id, { title: 'x'.repeat(101) }))).toEqual([400, { error: 'invalid' }])
    const huge = JSON.stringify({ page: pageWith(1), title: 'x'.repeat(NOTE_REQUEST_MAX_BYTES) })
    expect(await json(await create(cookie, huge))).toEqual([413, { error: 'too_large' }])
  })

  it("answers 404 for another account's note, or one that doesn't exist, on read, save, rename and delete", async () => {
    const owner = await signedIn()
    const stranger = await signedIn()
    const note = await created(owner.cookie, { page: pageWith(1), title: 'Mine' })
    for (const id of [note.id, NOWHERE, 'not-a-uuid']) {
      expect(await json(await read(stranger.cookie, id))).toEqual([404, { error: 'not_found' }])
      expect(await json(await change(stranger.cookie, id, { page: pageWith(9), revision: 1 }))).toEqual([
        404,
        { error: 'not_found' },
      ])
      expect(await json(await change(stranger.cookie, id, { title: 'Theirs' }))).toEqual([404, { error: 'not_found' }])
      expect(await json(await remove(stranger.cookie, id))).toEqual([404, { error: 'not_found' }])
    }
    expect(await (await read(owner.cookie, note.id)).json()).toMatchObject({ title: 'Mine', revision: 1 })
  })

  it('refuses a request that is signed out, or from another site', async () => {
    const { cookie } = await signedIn()
    const note = await created(cookie)
    expect(await json(await create(null))).toEqual([401, { error: 'signed_out' }])
    expect(await json(await read(null, note.id))).toEqual([401, { error: 'signed_out' }])
    expect(await json(await change(null, note.id, { title: 'X' }))).toEqual([401, { error: 'signed_out' }])
    expect(await json(await remove(null, note.id))).toEqual([401, { error: 'signed_out' }])
    expect(await json(await pageColor(null, { color: 'dark' }))).toEqual([401, { error: 'signed_out' }])
    const elsewhere = new Request(`${origin}/account/notes`, {
      method: 'POST',
      headers: { origin: 'https://evil.example', cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ page: pageWith(1) }),
    })
    expect((await handleNoteCreate(elsewhere)).status).toBe(403)
  })

  it('refuses the 121st save in a minute with when to retry', async () => {
    const { cookie } = await signedIn()
    const note = await created(cookie)
    for (let revision = 1; revision < NOTE_SAVE_LIMIT.max; revision++) {
      expect((await change(cookie, note.id, { page: pageWith(revision), revision })).status).toBe(200)
    }
    const [status, body] = await json(
      await change(cookie, note.id, { page: pageWith(999), revision: NOTE_SAVE_LIMIT.max }),
    )
    expect(status).toBe(429)
    expect(body).toEqual({ error: 'limited', retryAt: expect.any(String) })
    expect(new Date(body.retryAt).getTime()).toBeGreaterThan(Date.now())
    expect(await (await read(cookie, note.id)).json()).toMatchObject({ revision: NOTE_SAVE_LIMIT.max })
    const [createStatus, createBody] = await json(await create(cookie))
    expect([createStatus, createBody.error]).toEqual([429, 'limited'])
    expect(await raw`select 1 from notes`).toHaveLength(1)
  })

  it('saves the page colour as Auto, Light or Dark for the account, and refuses any other value', async () => {
    const { user, cookie } = await signedIn()
    const second = newSessionToken()
    await createSession(db(), { tokenHash: hashToken(second), userId: user.id, ip: null, userAgent: 'tablet' })
    const set = await pageColor(cookie, { color: 'dark' })
    expect(set.status).toBe(204)
    expect(await getNotesPageColor(db(), user.id)).toBe('dark')
    expect((await pageColor(`${cookieName}=${second}`, { color: 'light' })).status).toBe(204)
    expect(await getNotesPageColor(db(), user.id)).toBe('light')
    expect((await pageColor(cookie, { color: 'auto' })).status).toBe(204)
    expect(await getNotesPageColor(db(), user.id)).toBe('auto')
    expect(await json(await pageColor(cookie, { color: 'sepia' }))).toEqual([400, { error: 'invalid' }])
    expect(await getNotesPageColor(db(), user.id)).toBe('auto')
  })
})
