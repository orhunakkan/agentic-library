import { afterAll, describe, expect } from 'vitest'
import { refFor } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import { getLink } from '~/server/notes/links'
import {
  createNote,
  deleteNote,
  getNote,
  getNotesPageColor,
  listNotes,
  relinkNote,
  renameNote,
  saveFirstNotePage,
  saveNotePage,
  setNotePages,
  setNotesPageColor,
} from '~/server/notes/store'
import { EMPTY_PAGE, type NotePage } from '~/shared/notes/format'
import { MAX_NOTE_PAGES_PER_USER, MAX_NOTES_PER_USER, MAX_PAGES_PER_NOTE } from '~/shared/notes/limits'
import { it, raw } from '../../../support/server/db-test'
import { newReader } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const newUser = () => newReader(db())

const NOWHERE = '6f1c0000-0000-4000-8000-000000000000'

const pageWith = (...xs: number[]): NotePage => ({
  version: 1,
  strokes: xs.map((x) => ({ tool: 'pen', color: 'ink', width: 'medium', points: [x, 10, 50, x + 5, 20, 60] })),
})

let pageIds = 0
/** A new page id, distinct in every test. */
const pageId = () => `6f1c0000-0000-4000-8000-${String(++pageIds).padStart(12, '0')}`

async function note(userId: number, page: NotePage = pageWith(1), title: string | null = null) {
  const created = await createNote(db(), userId, { id: null, title, pages: [{ id: pageId(), page }] })
  if (typeof created === 'string' || 'linked' in created) throw new Error(JSON.stringify(created))
  return { ...created, pageId: await onlyPage(created.id) }
}

/** The id of a note's first page. */
async function onlyPage(noteId: string): Promise<string> {
  const [row] = await raw<{ id: string }[]>`select id from note_pages where note_id = ${noteId} order by position`
  if (!row) throw new Error('no page')
  return row.id
}

/** A note with several pages, the first of them holding `pageWith(1)`, the next `pageWith(2)`, and so on. */
async function noteWithPages(userId: number, count: number) {
  const pages = Array.from({ length: count }, (_, i) => ({ id: pageId(), page: pageWith(i + 1) }))
  const created = await createNote(db(), userId, { id: null, title: null, pages })
  if (typeof created === 'string' || 'linked' in created) throw new Error(JSON.stringify(created))
  return { ...created, pageIds: pages.map((page) => page.id) }
}

/** The ids and pages of a note's pages, in order. */
const pagesOf = async (userId: number, noteId: string) => (await getNote(db(), userId, noteId))?.pages

/** Fills an account up to `count` pages, in notes of 50 blank pages and one of what is left. */
async function fillPages(userId: number, count: number) {
  for (let made = 0; made < count; made += MAX_PAGES_PER_NOTE) {
    const [filler] = await raw<{ id: string }[]>`insert into notes (user_id) values (${userId}) returning id`
    await raw`
      insert into note_pages (note_id, position, page)
      select ${filler?.id ?? ''}, n, '{"version":1,"strokes":[]}'::jsonb
      from generate_series(0, ${Math.min(MAX_PAGES_PER_NOTE, count - made) - 1}) n`
  }
}

describe('the notes store', () => {
  it('creates a note at revision 1 and reads it back', async () => {
    const user = await newUser()
    const created = await note(user.id, pageWith(100, 200), 'Sketches')
    expect(created).toMatchObject({ revision: 1, existed: false })
    const stored = await getNote(db(), user.id, created.id)
    expect(stored).toMatchObject({
      id: created.id,
      title: 'Sketches',
      pages: [{ id: created.pageId, page: pageWith(100, 200) }],
      revision: 1,
    })
    expect(stored?.createdAt).toBeInstanceOf(Date)
    expect(stored?.updatedAt).toBeInstanceOf(Date)
  })

  it('makes a note with the id the client chose, and answers the same note when the create comes again', async () => {
    const [user, stranger] = [await newUser(), await newUser()]
    const chosen = '6f1c0000-0000-4000-8000-0000000000c1'
    const first = pageId()
    expect(
      await createNote(db(), user.id, { id: chosen, title: null, pages: [{ id: first, page: pageWith(1) }] }),
    ).toEqual({
      id: chosen,
      revision: 1,
      existed: false,
    })
    await saveNotePage(db(), user.id, chosen, first, pageWith(2), 1)
    const again = { id: chosen, title: null, pages: [{ id: first, page: pageWith(9) }] }
    expect(await createNote(db(), user.id, again)).toEqual({ id: chosen, revision: 2, existed: true })
    expect(await createNote(db(), stranger.id, { ...again, pages: [{ id: pageId(), page: pageWith(9) }] })).toBe(
      'taken',
    )
    expect(await raw`select id from notes`).toHaveLength(1)
    expect(await getNote(db(), user.id, chosen)).toMatchObject({
      pages: [{ id: first, page: pageWith(2) }],
      revision: 2,
    })
  })

  it('refuses a note past 1,000, counted per account', async () => {
    const [full, other] = [await newUser(), await newUser()]
    await raw`insert into notes (user_id) select ${full.id} from generate_series(1, ${MAX_NOTES_PER_USER - 1})`
    await note(full.id)
    expect(
      await createNote(db(), full.id, { id: null, title: null, pages: [{ id: pageId(), page: pageWith(1) }] }),
    ).toBe('limit')
    await note(other.id)
  })

  it('creates a note with several pages, kept in the order they were sent', async () => {
    const user = await newUser()
    const ids = [pageId(), pageId(), pageId()]
    const created = await createNote(db(), user.id, {
      id: null,
      title: null,
      pages: [
        { id: ids[0] ?? '', page: pageWith(3) },
        { id: ids[1] ?? '', page: EMPTY_PAGE },
        { id: ids[2] ?? '', page: pageWith(1, 2) },
      ],
    })
    if (typeof created === 'string' || 'linked' in created) throw new Error(JSON.stringify(created))
    expect(await pagesOf(user.id, created.id)).toEqual([
      { id: ids[0], page: pageWith(3) },
      { id: ids[1], page: EMPTY_PAGE },
      { id: ids[2], page: pageWith(1, 2) },
    ])
  })

  it('refuses a create past 2,000 pages in the account, and one with a page id another note has', async () => {
    const [full, other] = [await newUser(), await newUser()]
    await fillPages(full.id, MAX_NOTE_PAGES_PER_USER - 1)
    const two = [
      { id: pageId(), page: EMPTY_PAGE },
      { id: pageId(), page: EMPTY_PAGE },
    ]
    expect(await createNote(db(), full.id, { id: null, title: null, pages: two })).toBe('page-limit')
    const last = await createNote(db(), full.id, { id: null, title: null, pages: two.slice(0, 1) })
    expect(last).toMatchObject({ existed: false })
    expect(await createNote(db(), other.id, { id: null, title: null, pages: two.slice(1) })).toMatchObject({
      existed: false,
    })

    const used = await note(other.id)
    const clash = [{ id: used.pageId, page: pageWith(9) }]
    expect(await createNote(db(), other.id, { id: null, title: null, pages: clash })).toBe('invalid')
    expect(await getNote(db(), other.id, used.id)).toMatchObject({ pages: [{ id: used.pageId, page: pageWith(1) }] })
  })

  it('lists notes newest-updated first, without their pages', async () => {
    const user = await newUser()
    const first = await note(user.id, pageWith(1), 'First')
    const second = await note(user.id, pageWith(2), 'Second')
    await raw`update notes set updated_at = now() - interval '1 day' where id = ${second.id}`
    await saveNotePage(db(), user.id, first.id, first.pageId, pageWith(3), 1)
    await setNotePages(db(), user.id, second.id, [second.pageId, pageId(), pageId()], 1)
    await raw`update notes set updated_at = now() - interval '1 day' where id = ${second.id}`
    const rows = await listNotes(db(), user.id)
    expect(rows.map((row) => row.title)).toEqual(['First', 'Second'])
    expect(rows[0]).toEqual({
      id: first.id,
      title: 'First',
      revision: 2,
      pageCount: 1,
      createdAt: expect.any(Date),
      updatedAt: expect.any(Date),
    })
    expect(rows[1]).toMatchObject({ pageCount: 3, revision: 2 })
  })

  it('saves a page on its current revision, and refuses a stale one without changing anything', async () => {
    const user = await newUser()
    const created = await note(user.id)
    const save = (page: NotePage, base: number) => saveNotePage(db(), user.id, created.id, created.pageId, page, base)
    expect(await save(pageWith(2), 1)).toEqual({ revision: 2 })
    expect(await save(pageWith(3), 2)).toEqual({ revision: 3 })
    expect(await save(pageWith(4), 2)).toBe('conflict')
    expect(await getNote(db(), user.id, created.id)).toMatchObject({
      pages: [{ id: created.pageId, page: pageWith(3) }],
      revision: 3,
    })
  })

  it('saves one page of several, leaving the others as they were', async () => {
    const user = await newUser()
    const created = await noteWithPages(user.id, 3)
    const [first, second, third] = created.pageIds
    expect(await saveNotePage(db(), user.id, created.id, second ?? '', pageWith(7, 8), 1)).toEqual({ revision: 2 })
    expect(await pagesOf(user.id, created.id)).toEqual([
      { id: first, page: pageWith(1) },
      { id: second, page: pageWith(7, 8) },
      { id: third, page: pageWith(3) },
    ])
  })

  it('saves the first page of several by place, for the release before pages, on the current revision', async () => {
    const user = await newUser()
    const created = await noteWithPages(user.id, 2)
    const [first, second] = created.pageIds
    await setNotePages(db(), user.id, created.id, [second ?? '', first ?? ''], 1)
    expect(await saveFirstNotePage(db(), user.id, created.id, pageWith(7), 2)).toEqual({ revision: 3 })
    expect(await saveFirstNotePage(db(), user.id, created.id, pageWith(8), 2)).toBe('conflict')
    expect(await pagesOf(user.id, created.id)).toEqual([
      { id: second, page: pageWith(7) },
      { id: first, page: pageWith(1) },
    ])
  })

  it('gives a note with no page, made by the release before pages, its first page on such a save', async () => {
    const user = await newUser()
    const [made] = await raw<{ id: string }[]>`insert into notes (user_id) values (${user.id}) returning id`
    const id = made?.id ?? ''
    expect(await saveFirstNotePage(db(), user.id, id, pageWith(4), 1)).toEqual({ revision: 2 })
    expect(await getNote(db(), user.id, id)).toMatchObject({ revision: 2, pages: [{ page: pageWith(4) }] })
  })

  it("refuses to save a page the note doesn't have, changing nothing", async () => {
    const user = await newUser()
    const [mine, other] = [await note(user.id), await note(user.id)]
    for (const id of [pageId(), other.pageId]) {
      expect(await saveNotePage(db(), user.id, mine.id, id, pageWith(5), 1)).toBe('no-page')
    }
    expect(await getNote(db(), user.id, mine.id)).toMatchObject({ revision: 1, pages: [{ page: pageWith(1) }] })
    expect(await getNote(db(), user.id, other.id)).toMatchObject({ revision: 1, pages: [{ page: pageWith(1) }] })
  })

  it('reorders, deletes and adds pages, each change on the current revision', async () => {
    const user = await newUser()
    const created = await noteWithPages(user.id, 3)
    const [first = '', second = '', third = ''] = created.pageIds
    expect(await setNotePages(db(), user.id, created.id, [third, first, second], 1)).toEqual({ revision: 2 })
    expect((await pagesOf(user.id, created.id))?.map((page) => page.id)).toEqual([third, first, second])

    expect(await setNotePages(db(), user.id, created.id, [third, second], 2)).toEqual({ revision: 3 })
    expect(await pagesOf(user.id, created.id)).toEqual([
      { id: third, page: pageWith(3) },
      { id: second, page: pageWith(2) },
    ])

    const added = pageId()
    expect(await setNotePages(db(), user.id, created.id, [added, third, second], 3)).toEqual({ revision: 4 })
    expect(await pagesOf(user.id, created.id)).toEqual([
      { id: added, page: EMPTY_PAGE },
      { id: third, page: pageWith(3) },
      { id: second, page: pageWith(2) },
    ])
    expect(await raw`select 1 from note_pages`).toHaveLength(3)
  })

  it('refuses a page list on a stale revision, changing nothing', async () => {
    const user = await newUser()
    const created = await noteWithPages(user.id, 2)
    const [first = '', second = ''] = created.pageIds
    await saveNotePage(db(), user.id, created.id, first, pageWith(4), 1)
    expect(await setNotePages(db(), user.id, created.id, [second], 1)).toBe('conflict')
    expect(await getNote(db(), user.id, created.id)).toMatchObject({
      revision: 2,
      pages: [{ id: first }, { id: second }],
    })
  })

  it("refuses a page list holding another note's page, a repeated page, none or more than 50", async () => {
    const user = await newUser()
    const [mine, other] = [await note(user.id), await note(user.id)]
    const tooMany = Array.from({ length: MAX_PAGES_PER_NOTE + 1 }, pageId)
    for (const ids of [[mine.pageId, other.pageId], [mine.pageId, mine.pageId], [], tooMany]) {
      expect(await setNotePages(db(), user.id, mine.id, ids, 1)).toBe('invalid')
    }
    expect(await getNote(db(), user.id, mine.id)).toMatchObject({ revision: 1, pages: [{ id: mine.pageId }] })
    expect(await getNote(db(), user.id, other.id)).toMatchObject({ revision: 1, pages: [{ id: other.pageId }] })
  })

  it('refuses a page list that would take the account past 2,000 pages, but lets it reorder and delete', async () => {
    const user = await newUser()
    const created = await noteWithPages(user.id, 2)
    const [first = '', second = ''] = created.pageIds
    await fillPages(user.id, MAX_NOTE_PAGES_PER_USER - 2)
    expect(await setNotePages(db(), user.id, created.id, [first, second, pageId()], 1)).toBe('page-limit')
    expect(await setNotePages(db(), user.id, created.id, [second, first], 1)).toEqual({ revision: 2 })
    expect(await setNotePages(db(), user.id, created.id, [second], 2)).toEqual({ revision: 3 })
    expect(await setNotePages(db(), user.id, created.id, [second, pageId()], 3)).toEqual({ revision: 4 })
  })

  it('keeps the height of a note in the text true to its first page, through saves and page changes', async () => {
    const user = await newUser()
    /** A pen reaches 7 units past its points, and the height leaves 60 below that. */
    const inkTo = (y: number): NotePage => ({
      version: 1,
      strokes: [{ tool: 'pen', color: 'ink', width: 'medium', points: [5, y, 50] }],
    })
    const [first, second] = [pageId(), pageId()]
    const link = {
      book: refFor('pride-and-prejudice'),
      row: {
        kind: 'page' as const,
        highlightId: null,
        chapter: 'chapter-6',
        page: 2,
        start: 0,
        end: 3,
        exact: 'The',
        prefix: '',
        suffix: '',
        stripHeight: 300,
      },
    }
    const created = await createNote(db(), user.id, {
      id: null,
      title: null,
      pages: [
        { id: first, page: inkTo(1000) },
        { id: second, page: inkTo(2000) },
      ],
      link,
    })
    if (typeof created === 'string' || 'linked' in created) throw new Error(JSON.stringify(created))
    const height = async () => (await getLink(db(), user.id, created.id))?.stripHeight
    expect(await height()).toBe(1067)
    await saveNotePage(db(), user.id, created.id, first, inkTo(1100), 1)
    expect(await height()).toBe(1167)
    await saveNotePage(db(), user.id, created.id, second, inkTo(2100), 2)
    expect(await height()).toBe(1167)
    await saveFirstNotePage(db(), user.id, created.id, inkTo(1200), 3)
    expect(await height()).toBe(1267)
    await setNotePages(db(), user.id, created.id, [second, first], 4)
    expect(await height()).toBe(2167)
    await setNotePages(db(), user.id, created.id, [first], 5)
    expect(await height()).toBe(1267)

    /** Off the text, a save gives it no height; back in it, the height is the page's as it is then. */
    await relinkNote(db(), user.id, created.id, { ...link, row: { ...link.row, stripHeight: null } })
    await saveNotePage(db(), user.id, created.id, first, inkTo(1500), 6)
    expect(await height()).toBeNull()
    await relinkNote(db(), user.id, created.id, link)
    expect(await height()).toBe(1567)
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
      expect(await saveFirstNotePage(db(), stranger.id, id, pageWith(9), 1)).toBe('missing')
      expect(await saveNotePage(db(), stranger.id, id, created.pageId, pageWith(9), 1)).toBe('missing')
      expect(await setNotePages(db(), stranger.id, id, [created.pageId], 1)).toBe('missing')
      expect(await renameNote(db(), stranger.id, id, 'Theirs')).toBe('missing')
      expect(await deleteNote(db(), stranger.id, id)).toBe(false)
    }
    expect(await listNotes(db(), stranger.id)).toEqual([])
    expect(await getNote(db(), owner.id, created.id)).toMatchObject({
      title: 'Mine',
      pages: [{ id: created.pageId, page: pageWith(1) }],
      revision: 1,
    })
  })

  it("deletes a user's notes with the user", async () => {
    const [leaving, staying] = [await newUser(), await newUser()]
    await note(leaving.id)
    const kept = await note(staying.id)
    await raw`delete from users where id = ${leaving.id}`
    expect(await raw`select id from notes`).toEqual([{ id: kept.id }])
    expect(await raw`select id from note_pages`).toEqual([{ id: kept.pageId }])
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
