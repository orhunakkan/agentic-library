import { afterAll, describe, expect } from 'vitest'
import { handleNote, handleNotes } from '~/server/api/v1/notes'
import { closeDb } from '~/server/db'
import type { NotePage } from '~/shared/notes/format'
import { apiReader, get, origin, read } from '../../../../support/server/api'
import { it, raw } from '../../../../support/server/db-test'

afterAll(async () => {
  await closeDb()
})

const PAGE: NotePage = {
  version: 1,
  strokes: [{ tool: 'pen', color: 'ink', width: 'fine', points: [10, 20, 50, 30, 40, 60] }],
}

const BLANK: NotePage = { version: 1, strokes: [] }

/** A note holding `pages`, one page of PAGE unless told otherwise. */
async function note(userId: number, title: string | null, updatedAt: string, pages: NotePage[] = [PAGE]) {
  const [row] = await raw<{ id: string; created_at: Date }[]>`
    insert into notes (user_id, title, updated_at) values (${userId}, ${title}, ${updatedAt}) returning id, created_at`
  for (const [position, page] of pages.entries()) {
    await raw`
      insert into note_pages (note_id, position, page) values (${row?.id ?? ''}, ${position}, ${raw.json(page as never)})`
  }
  return { id: row?.id as string, createdAt: row?.created_at.toISOString() }
}

describe('GET /api/v1/notes', () => {
  it('lists the reader’s notes, newest change first, with absolute links and no pages', async () => {
    const { user, token } = await apiReader()
    const older = await note(user.id, 'Older', '2026-11-01T10:00:00Z')
    const newer = await note(user.id, null, '2026-11-02T10:00:00Z', [PAGE, BLANK, PAGE])
    expect(await read(await handleNotes(get('/api/v1/notes', { bearer: token })))).toEqual([
      200,
      {
        items: [
          {
            id: newer.id,
            title: null,
            revision: 1,
            pageCount: 3,
            createdAt: newer.createdAt,
            updatedAt: '2026-11-02T10:00:00.000Z',
            url: `${origin}/account/notes/${newer.id}`,
          },
          {
            id: older.id,
            title: 'Older',
            revision: 1,
            pageCount: 1,
            createdAt: older.createdAt,
            updatedAt: '2026-11-01T10:00:00.000Z',
            url: `${origin}/account/notes/${older.id}`,
          },
        ],
        next: null,
      },
    ])
  })

  it('never lists another reader’s notes', async () => {
    const { token } = await apiReader()
    const other = await apiReader()
    await note(other.user.id, 'Theirs', '2026-11-01T10:00:00Z')
    expect(await read(await handleNotes(get('/api/v1/notes', { bearer: token })))).toEqual([
      200,
      { items: [], next: null },
    ])
  })

  it('takes no query', async () => {
    const { token } = await apiReader()
    expect((await handleNotes(get('/api/v1/notes?limit=5', { bearer: token }))).status).toBe(400)
  })
})

describe('GET /api/v1/notes/<id>', () => {
  it('answers one note with every page, in order', async () => {
    const { user, token } = await apiReader()
    const mine = await note(user.id, 'Sketch', '2026-11-01T10:00:00Z', [BLANK, PAGE])
    expect(await read(await handleNote(get(`/api/v1/notes/${mine.id}`, { bearer: token }), mine.id))).toEqual([
      200,
      {
        id: mine.id,
        title: 'Sketch',
        revision: 1,
        pageCount: 2,
        createdAt: mine.createdAt,
        updatedAt: '2026-11-01T10:00:00.000Z',
        url: `${origin}/account/notes/${mine.id}`,
        pages: [
          { ...BLANK, template: 'grid' },
          { ...PAGE, template: 'grid' },
        ],
      },
    ])
  })

  it('answers each page’s template, a grid for a page stored without one', async () => {
    const { user, token } = await apiReader()
    const lined: NotePage = { ...PAGE, template: 'lined' }
    const mine = await note(user.id, 'Ruled', '2026-11-01T10:00:00Z', [lined, PAGE])
    const [status, body] = await read(await handleNote(get(`/api/v1/notes/${mine.id}`, { bearer: token }), mine.id))
    expect(status).toBe(200)
    expect(body).toMatchObject({ pages: [lined, { ...PAGE, template: 'grid' }] })
  })

  it('answers 404 for another reader’s note, one that isn’t there and an id that isn’t one', async () => {
    const { token } = await apiReader()
    const other = await apiReader()
    const theirs = await note(other.user.id, 'Theirs', '2026-11-01T10:00:00Z')
    for (const id of [theirs.id, '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f', 'not-an-id'])
      expect(await read(await handleNote(get(`/api/v1/notes/${id}`, { bearer: token }), id)), id).toEqual([
        404,
        { error: 'not_found' },
      ])
  })
})
