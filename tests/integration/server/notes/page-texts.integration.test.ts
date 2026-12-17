import { afterAll, describe, expect } from 'vitest'
import { closeDb, getDb } from '~/server/db'
import { dropOwnText, noteTexts, pageTexts, saveOwnText, savePageText, storedPage } from '~/server/notes/page-texts'
import { createNote, deleteNote, saveNotePage, setNotePages } from '~/server/notes/store'
import type { NotePage } from '~/shared/notes/format'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

let users = 0
const newUser = async () => (await testUser(db(), `reader-${++users}`, null, 'member')).id

const pageWith = (x: number): NotePage => ({
  version: 1,
  strokes: [{ tool: 'pen', color: 'ink', width: 'medium', points: [x, 10, 50, x + 5, 20, 60] }],
})

let pageIds = 0
const pageId = () => `7a2c0000-0000-4000-8000-${String(++pageIds).padStart(12, '0')}`

/** A note of `count` pages, the first holding `pageWith(1)`, the next `pageWith(2)`, and so on. */
async function noteWithPages(userId: number, count: number, title: string | null = null) {
  const pages = Array.from({ length: count }, (_, i) => ({ id: pageId(), page: pageWith(i + 1) }))
  const created = await createNote(db(), userId, { id: null, title, pages })
  if (typeof created === 'string' || 'linked' in created) throw new Error(JSON.stringify(created))
  return { id: created.id, revision: created.revision, pageIds: pages.map((page) => page.id) }
}

/** Reads the page and saves `text` for it, with the md5 read alongside, as the endpoint does. */
async function read(userId: number, noteId: string, id: string, text: string) {
  const stored = await storedPage(db(), userId, noteId, id)
  if (!stored) throw new Error('no page')
  return savePageText(db(), userId, noteId, id, { text, model: 'claude-haiku-5-5', pageMd5: stored.md5 })
}

describe('note page texts', () => {
  it('reads a page with the md5 of its stored JSON, and nothing for a page that is not the reader’s', async () => {
    const owner = await newUser()
    const other = await newUser()
    const note = await noteWithPages(owner, 2)
    const [first = '', second = ''] = note.pageIds
    const stored = await storedPage(db(), owner, note.id, first)
    expect(stored?.page).toEqual(pageWith(1))
    expect(stored?.md5).toMatch(/^[0-9a-f]{32}$/)
    expect((await storedPage(db(), owner, note.id, second))?.md5).not.toBe(stored?.md5)
    expect(await storedPage(db(), other, note.id, first)).toBeNull()
    expect(await storedPage(db(), owner, note.id, 'not-a-uuid')).toBeNull()
    expect(await storedPage(db(), owner, 'not-a-uuid', first)).toBeNull()
  })

  it('keeps a page’s text, current until the page is saved again', async () => {
    const owner = await newUser()
    const note = await noteWithPages(owner, 2)
    const [first = '', second = ''] = note.pageIds
    expect(await read(owner, note.id, second, 'Second page')).toBe('saved')
    expect(await read(owner, note.id, first, 'First page')).toBe('saved')
    const texts = await pageTexts(db(), owner, note.id)
    expect(texts.map(({ pageId, text, model, current }) => ({ pageId, text, model, current }))).toEqual([
      { pageId: first, text: 'First page', model: 'claude-haiku-5-5', current: true },
      { pageId: second, text: 'Second page', model: 'claude-haiku-5-5', current: true },
    ])
    expect(texts[0]?.readAt).toBeInstanceOf(Date)

    await saveNotePage(db(), owner, note.id, first, pageWith(9), note.revision)
    expect((await pageTexts(db(), owner, note.id)).map((t) => t.current)).toEqual([false, true])

    expect(await read(owner, note.id, first, 'Read again')).toBe('saved')
    expect((await pageTexts(db(), owner, note.id))[0]).toMatchObject({ text: 'Read again', current: true })
  })

  it('keeps a page’s text current when only its template changes, as a model reads the ink alone', async () => {
    const owner = await newUser()
    const note = await noteWithPages(owner, 1)
    const [first = ''] = note.pageIds
    const grid = await storedPage(db(), owner, note.id, first)
    await read(owner, note.id, first, 'The ink')
    const current = async () => (await pageTexts(db(), owner, note.id)).map((text) => text.current)

    const lined = { ...pageWith(1), template: 'lined' as const }
    await saveNotePage(db(), owner, note.id, first, lined, note.revision)
    expect(await storedPage(db(), owner, note.id, first)).toEqual({ page: lined, md5: grid?.md5 })
    expect(await current()).toEqual([true])
    await saveNotePage(db(), owner, note.id, first, { ...pageWith(8), template: 'lined' }, note.revision + 1)
    expect(await current()).toEqual([false])

    expect(await read(owner, note.id, first, 'The new ink')).toBe('saved')
    expect(await current()).toEqual([true])
    await saveNotePage(db(), owner, note.id, first, pageWith(8), note.revision + 2)
    expect(await current()).toEqual([true])
  })

  it('keeps the text of a read under way while the page’s template changed', async () => {
    const owner = await newUser()
    const note = await noteWithPages(owner, 1)
    const [first = ''] = note.pageIds
    const before = await storedPage(db(), owner, note.id, first)
    expect(await read(owner, note.id, first, 'Earlier')).toBe('saved')
    await saveNotePage(db(), owner, note.id, first, { ...pageWith(1), template: 'dotted' }, note.revision)
    const later = { text: 'Later', model: 'm', pageMd5: before?.md5 ?? '' }
    expect(await savePageText(db(), owner, note.id, first, later)).toBe('saved')
    expect((await pageTexts(db(), owner, note.id))[0]).toMatchObject({ text: 'Later', current: true })
  })

  it('still matches a text stored before pages had templates, by the md5 of the whole page', async () => {
    const owner = await newUser()
    const note = await noteWithPages(owner, 1)
    const [first = ''] = note.pageIds
    await raw`
      insert into note_page_texts (page_id, text, page_md5, model)
      select id, 'Before', md5(page::text), 'm' from note_pages where id = ${first}`
    expect((await pageTexts(db(), owner, note.id))[0]).toMatchObject({ text: 'Before', current: true })
  })

  it('stores text read from an older page as out of date', async () => {
    const owner = await newUser()
    const note = await noteWithPages(owner, 1)
    const [first = ''] = note.pageIds
    const before = await storedPage(db(), owner, note.id, first)
    await saveNotePage(db(), owner, note.id, first, pageWith(7), note.revision)
    await savePageText(db(), owner, note.id, first, { text: 'Old', model: 'm', pageMd5: before?.md5 ?? '' })
    expect((await pageTexts(db(), owner, note.id))[0]?.current).toBe(false)
  })

  it('keeps a current text when a read of an older page finishes after it', async () => {
    const owner = await newUser()
    const note = await noteWithPages(owner, 1)
    const [first = ''] = note.pageIds
    const before = await storedPage(db(), owner, note.id, first)
    await saveNotePage(db(), owner, note.id, first, pageWith(7), note.revision)
    expect(await read(owner, note.id, first, 'Newer')).toBe('saved')
    expect(
      await savePageText(db(), owner, note.id, first, { text: 'Older', model: 'm', pageMd5: before?.md5 ?? '' }),
    ).toBe('kept')
    expect((await pageTexts(db(), owner, note.id))[0]).toMatchObject({ text: 'Newer', current: true })
  })

  it('refuses to save text for someone else’s page', async () => {
    const owner = await newUser()
    const other = await newUser()
    const note = await noteWithPages(owner, 1)
    const [first = ''] = note.pageIds
    const md5 = 'a'.repeat(32)
    expect(await savePageText(db(), other, note.id, first, { text: 'x', model: 'm', pageMd5: md5 })).toBe('missing')
    expect(await savePageText(db(), owner, note.id, pageId(), { text: 'x', model: 'm', pageMd5: md5 })).toBe('missing')
    expect(await savePageText(db(), owner, 'nope', first, { text: 'x', model: 'm', pageMd5: md5 })).toBe('missing')
    expect(await pageTexts(db(), owner, note.id)).toEqual([])
    expect(await pageTexts(db(), other, note.id)).toEqual([])
  })

  it('deletes a page’s text with the page, and every text with the note', async () => {
    const owner = await newUser()
    const note = await noteWithPages(owner, 2)
    const [first = '', second = ''] = note.pageIds
    await read(owner, note.id, first, 'One')
    await read(owner, note.id, second, 'Two')
    await setNotePages(db(), owner, note.id, [second], note.revision)
    expect((await pageTexts(db(), owner, note.id)).map((t) => t.text)).toEqual(['Two'])
    await deleteNote(db(), owner, note.id)
    expect(await pageTexts(db(), owner, note.id)).toEqual([])
  })

  it('lists every note’s page texts in page order, for search', async () => {
    const owner = await newUser()
    const other = await newUser()
    const one = await noteWithPages(owner, 2)
    const two = await noteWithPages(owner, 1)
    const theirs = await noteWithPages(other, 1)
    await read(owner, one.id, one.pageIds[1] ?? '', 'Later')
    await read(owner, one.id, one.pageIds[0] ?? '', 'Earlier')
    await read(other, theirs.id, theirs.pageIds[0] ?? '', 'Not mine')
    const texts = await noteTexts(db(), owner)
    expect(texts.get(one.id)).toEqual(['Earlier', 'Later'])
    expect(texts.has(two.id)).toBe(false)
    expect(texts.has(theirs.id)).toBe(false)
  })
})

describe('a page’s text as the reader typed it', () => {
  /** A reader's note of one inked page, and what saves their text for it. */
  async function corrected() {
    const owner = await newUser()
    const note = await noteWithPages(owner, 1)
    const [page = ''] = note.pageIds
    const save = (text: string, basedOn: string | null, revision = note.revision) =>
      saveOwnText(db(), owner, note.id, page, { text, basedOn, revision })
    const only = async () => (await pageTexts(db(), owner, note.id))[0]
    return { owner, note, page, save, only }
  }

  it('is kept as the page’s text, current, beside the model that read it before', async () => {
    const { owner, note, page, save, only } = await corrected()
    await read(owner, note.id, page, 'Suply')
    expect((await only())?.own).toBeNull()
    const saved = await save('Supply', 'Suply')
    const expected = {
      pageId: page,
      text: 'Supply',
      model: 'claude-haiku-5-5',
      readAt: expect.any(Date),
      current: true,
      own: { text: 'Supply', at: expect.any(Date) },
    }
    expect(saved).toEqual(expected)
    expect(await only()).toEqual(expected)
    expect((await noteTexts(db(), owner)).get(note.id)).toEqual(['Supply'])
  })

  it('can be typed for a page never read, with no model', async () => {
    const { save, only } = await corrected()
    expect(await save('By hand', null)).toMatchObject({ text: 'By hand', model: null, current: true })
    expect(await only()).toMatchObject({ text: 'By hand', model: null, own: { text: 'By hand' } })
  })

  it('makes an out-of-date text current, and is out of date itself once the ink changes', async () => {
    const { owner, note, page, save, only } = await corrected()
    await read(owner, note.id, page, 'Old ink')
    await saveNotePage(db(), owner, note.id, page, pageWith(7), note.revision)
    expect(await only()).toMatchObject({ current: false })
    expect(await save('New ink', 'Old ink', note.revision + 1)).toMatchObject({ current: true })
    await saveNotePage(db(), owner, note.id, page, pageWith(8), note.revision + 1)
    expect(await only()).toMatchObject({ text: 'New ink', current: false, own: { text: 'New ink' } })
  })

  it('stays beside the new reading of a changed page, until the reader takes theirs or drops it', async () => {
    const { owner, note, page, save, only } = await corrected()
    await save('Mine', null)
    await saveNotePage(db(), owner, note.id, page, pageWith(7), note.revision)
    expect(await read(owner, note.id, page, 'Mine and more')).toBe('saved')
    expect(await only()).toMatchObject({ text: 'Mine and more', model: 'claude-haiku-5-5', own: { text: 'Mine' } })

    expect(await save('Mine', 'Mine and more', note.revision + 1)).toMatchObject({
      text: 'Mine',
      own: { text: 'Mine' },
    })
    await saveNotePage(db(), owner, note.id, page, pageWith(9), note.revision + 1)
    await read(owner, note.id, page, 'Read once more')
    expect(await dropOwnText(db(), owner, note.id, page)).toMatchObject({ text: 'Read once more', own: null })
    expect(await only()).toMatchObject({ text: 'Read once more', current: true, own: null })
  })

  it('is kept when a read of the same ink ends after it was saved', async () => {
    const { owner, note, page, save, only } = await corrected()
    const underWay = await storedPage(db(), owner, note.id, page)
    await save('Mine', null)
    const late = { text: 'The model’s', model: 'm', pageMd5: underWay?.md5 ?? '' }
    expect(await savePageText(db(), owner, note.id, page, late)).toBe('kept')
    expect(await only()).toMatchObject({ text: 'Mine', own: { text: 'Mine' } })
  })

  it('isn’t dropped while it is the page’s text, as when another tab has taken it up again', async () => {
    const { owner, note, page, save, only } = await corrected()
    await save('Mine', null)
    expect(await dropOwnText(db(), owner, note.id, page)).toMatchObject({ text: 'Mine', own: { text: 'Mine' } })
    expect(await only()).toMatchObject({ own: { text: 'Mine' } })
  })

  it('is removed with the page’s text when saved empty, even once the page’s ink is erased', async () => {
    const { owner, note, page, save, only } = await corrected()
    await save('Mine', null)
    expect(await save('', 'Mine')).toBeNull()
    expect(await only()).toBeUndefined()
    expect(await save('', null)).toBeNull()

    await save('Again', null)
    await saveNotePage(db(), owner, note.id, page, { version: 1, strokes: [] }, note.revision)
    expect(await save('More', 'Again', note.revision + 1)).toBe('empty')
    expect(await save('', 'Again', note.revision + 1)).toBeNull()
    expect(await only()).toBeUndefined()
  })

  it('is refused over a text that isn’t the one it was based on', async () => {
    const { owner, note, page, save, only } = await corrected()
    expect(await save('Mine', 'Never there')).toBe('changed')
    expect(await only()).toBeUndefined()
    await read(owner, note.id, page, 'The model’s')
    for (const basedOn of [null, 'Something older']) {
      expect(await save('Mine', basedOn)).toBe('changed')
      expect(await save('', basedOn)).toBe('changed')
    }
    expect(await only()).toMatchObject({ text: 'The model’s', own: null })
  })

  it('is answered as saved or removed when the same save is sent again, as after its answer was lost', async () => {
    const { owner, note, page, save, only } = await corrected()
    await read(owner, note.id, page, 'The model’s')
    const saved = await save('Mine', 'The model’s')
    expect(await save('Mine', 'The model’s')).toEqual(saved)
    expect(await save('Mine', null)).toEqual(saved)
    expect(await save('', 'Mine')).toBeNull()
    expect(await save('', 'Mine')).toBeNull()

    /** The same words, but read by a model, or typed for the page as it was, aren't that save. */
    await read(owner, note.id, page, 'Same words')
    expect(await save('Same words', 'Something older')).toBe('changed')
    await save('Same words', 'Same words')
    await saveNotePage(db(), owner, note.id, page, pageWith(7), note.revision)
    expect(await save('Same words', 'Something older', note.revision + 1)).toBe('changed')
    expect(await only()).toMatchObject({ current: false })
  })

  it('is refused once the note was saved elsewhere, whatever the text', async () => {
    const { owner, note, page, save, only } = await corrected()
    await saveNotePage(db(), owner, note.id, page, pageWith(7), note.revision)
    expect(await save('Mine', null)).toBe('conflict')
    expect(await save('Mine', 'Not it')).toBe('conflict')
    expect(await only()).toBeUndefined()
  })

  it('belongs to the reader’s own page alone', async () => {
    const { owner, note, page, save, only } = await corrected()
    const other = await newUser()
    const mine = { text: 'Theirs', basedOn: null, revision: note.revision }
    expect(await saveOwnText(db(), other, note.id, page, mine)).toBe('missing')
    expect(await saveOwnText(db(), owner, note.id, pageId(), mine)).toBe('missing')
    expect(await saveOwnText(db(), owner, 'nope', page, mine)).toBe('missing')
    expect(await saveOwnText(db(), owner, note.id, 'nope', mine)).toBe('missing')
    expect(await dropOwnText(db(), owner, note.id, page)).toBeNull()
    await save('Mine', null)
    expect(await dropOwnText(db(), other, note.id, page)).toBeNull()
    expect(await only()).toMatchObject({ text: 'Mine' })
  })
})
