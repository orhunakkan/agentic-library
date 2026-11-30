import { afterAll, describe, expect } from 'vitest'
import { closeDb, getDb } from '~/server/db'
import {
  createNote,
  deleteNote,
  getNote,
  getNotesPageColor,
  listNotes,
  renameNote,
  saveNotePage,
  setNotesPageColor,
} from '~/server/notes/store'
import type { NotePage } from '~/shared/notes/format'
import { MAX_NOTES_PER_USER } from '~/shared/notes/limits'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

let users = 0
const newUser = () => testUser(db(), `writer-${++users}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')

const NOWHERE = '6f1c0000-0000-4000-8000-000000000000'

const pageWith = (...xs: number[]): NotePage => ({
  version: 1,
  strokes: xs.map((x) => ({ tool: 'pen', color: 'ink', width: 'medium', points: [x, 10, 50, x + 5, 20, 60] })),
})

async function note(userId: number, page: NotePage = pageWith(1), title: string | null = null) {
  const created = await createNote(db(), userId, { id: null, title, page })
  if (typeof created === 'string') throw new Error(created)
  return created
}

describe('the notes store', () => {
  it('creates a note at revision 1 and reads it back', async () => {
    const user = await newUser()
    const created = await note(user.id, pageWith(100, 200), 'Sketches')
    expect(created).toMatchObject({ revision: 1, existed: false })
    const stored = await getNote(db(), user.id, created.id)
    expect(stored).toMatchObject({ id: created.id, title: 'Sketches', page: pageWith(100, 200), revision: 1 })
    expect(stored?.createdAt).toBeInstanceOf(Date)
    expect(stored?.updatedAt).toBeInstanceOf(Date)
  })

  it('makes a note with the id the client chose, and answers the same note when the create comes again', async () => {
    const [user, stranger] = [await newUser(), await newUser()]
    const chosen = '6f1c0000-0000-4000-8000-0000000000c1'
    expect(await createNote(db(), user.id, { id: chosen, title: null, page: pageWith(1) })).toEqual({
      id: chosen,
      revision: 1,
      existed: false,
    })
    await saveNotePage(db(), user.id, chosen, pageWith(2), 1)
    expect(await createNote(db(), user.id, { id: chosen, title: null, page: pageWith(9) })).toEqual({
      id: chosen,
      revision: 2,
      existed: true,
    })
    expect(await createNote(db(), stranger.id, { id: chosen, title: null, page: pageWith(9) })).toBe('taken')
    expect(await raw`select id from notes`).toHaveLength(1)
    expect(await getNote(db(), user.id, chosen)).toMatchObject({ page: pageWith(2), revision: 2 })
  })

  it('refuses a note past 1,000, counted per account', async () => {
    const [full, other] = [await newUser(), await newUser()]
    await raw`
      insert into notes (user_id, page)
      select ${full.id}, '{"version":1,"strokes":[]}'::jsonb from generate_series(1, ${MAX_NOTES_PER_USER - 1})`
    await note(full.id)
    expect(await createNote(db(), full.id, { id: null, title: null, page: pageWith(1) })).toBe('limit')
    await note(other.id)
  })

  it('lists notes newest-updated first, without their pages', async () => {
    const user = await newUser()
    const first = await note(user.id, pageWith(1), 'First')
    const second = await note(user.id, pageWith(2), 'Second')
    await raw`update notes set updated_at = now() - interval '1 day' where id = ${second.id}`
    await saveNotePage(db(), user.id, first.id, pageWith(3), 1)
    const rows = await listNotes(db(), user.id)
    expect(rows.map((row) => row.title)).toEqual(['First', 'Second'])
    expect(rows[0]).toEqual({
      id: first.id,
      title: 'First',
      revision: 2,
      createdAt: expect.any(Date),
      updatedAt: expect.any(Date),
    })
  })

  it('saves a page on its current revision, and refuses a stale one without changing anything', async () => {
    const user = await newUser()
    const created = await note(user.id)
    expect(await saveNotePage(db(), user.id, created.id, pageWith(2), 1)).toEqual({ revision: 2 })
    expect(await saveNotePage(db(), user.id, created.id, pageWith(3), 2)).toEqual({ revision: 3 })
    expect(await saveNotePage(db(), user.id, created.id, pageWith(4), 2)).toBe('conflict')
    expect(await getNote(db(), user.id, created.id)).toMatchObject({ page: pageWith(3), revision: 3 })
  })

  it('renames a note and clears its title, keeping its revision', async () => {
    const user = await newUser()
    const created = await note(user.id, pageWith(1), 'Old')
    expect(await renameNote(db(), user.id, created.id, 'New')).toEqual({ revision: 1 })
    expect((await getNote(db(), user.id, created.id))?.title).toBe('New')
    expect(await renameNote(db(), user.id, created.id, null)).toEqual({ revision: 1 })
    expect((await getNote(db(), user.id, created.id))?.title).toBeNull()
  })

  it('deletes a note for good', async () => {
    const user = await newUser()
    const created = await note(user.id)
    expect(await deleteNote(db(), user.id, created.id)).toBe(true)
    expect(await getNote(db(), user.id, created.id)).toBeNull()
    expect(await deleteNote(db(), user.id, created.id)).toBe(false)
  })

  it("can't read, save, rename or delete another account's note, or one that isn't there", async () => {
    const [owner, stranger] = [await newUser(), await newUser()]
    const created = await note(owner.id, pageWith(1), 'Mine')
    for (const id of [created.id, NOWHERE, 'not-a-uuid']) {
      expect(await getNote(db(), stranger.id, id)).toBeNull()
      expect(await saveNotePage(db(), stranger.id, id, pageWith(9), 1)).toBe('missing')
      expect(await renameNote(db(), stranger.id, id, 'Theirs')).toBe('missing')
      expect(await deleteNote(db(), stranger.id, id)).toBe(false)
    }
    expect(await listNotes(db(), stranger.id)).toEqual([])
    expect(await getNote(db(), owner.id, created.id)).toMatchObject({ title: 'Mine', page: pageWith(1), revision: 1 })
  })

  it("deletes a user's notes with the user", async () => {
    const [leaving, staying] = [await newUser(), await newUser()]
    await note(leaving.id)
    const kept = await note(staying.id)
    await raw`delete from users where id = ${leaving.id}`
    expect(await raw`select id from notes`).toEqual([{ id: kept.id }])
  })

  it('keeps the page colour on the account: Auto until it is set, then Light or Dark', async () => {
    const user = await newUser()
    expect(await getNotesPageColor(db(), user.id)).toBe('auto')
    await setNotesPageColor(db(), user.id, 'dark')
    expect(await getNotesPageColor(db(), user.id)).toBe('dark')
    await setNotesPageColor(db(), user.id, 'light')
    expect(await getNotesPageColor(db(), user.id)).toBe('light')
    await setNotesPageColor(db(), user.id, 'auto')
    expect(await getNotesPageColor(db(), user.id)).toBe('auto')
    expect(await raw`select notes_page_color from users where id = ${user.id}`).toEqual([{ notes_page_color: null }])
  })
})
