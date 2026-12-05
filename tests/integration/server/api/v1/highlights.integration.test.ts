import { afterAll, beforeEach, describe, expect } from 'vitest'
import { resetApiPacing } from '~/server/api/pacing'
import { handleHighlights } from '~/server/api/v1/highlights'
import { openTextBook } from '~/server/books/book'
import { closeDb } from '~/server/db'
import type { ApiHighlight, ApiPage } from '~/shared/api/v1'
import { privateBookSlug } from '~/shared/content/book-slug'
import { apiReader, get, origin, read } from '../../../../support/server/api'
import { readyEbook } from '../../../../support/server/audiobooks'
import { it, raw } from '../../../../support/server/db-test'

afterAll(async () => {
  await closeDb()
})

beforeEach(resetApiPacing)

async function page(token: string, query = ''): Promise<ApiPage<ApiHighlight>> {
  const response = await handleHighlights(get(`/api/v1/highlights${query}`, { bearer: token }))
  expect(response.status, query).toBe(200)
  return (await response.json()) as ApiPage<ApiHighlight>
}

/** Every highlight from the first page on, following `next`, with `limit` a page. */
async function walk(token: string, query: string, limit: number): Promise<{ pages: number; items: ApiHighlight[] }> {
  const items: ApiHighlight[] = []
  let pages = 0
  let next: string | null = null
  do {
    const cursor = next === null ? '' : `&cursor=${next}`
    const answer = await page(token, `?limit=${limit}${query}${cursor}`)
    pages += 1
    items.push(...answer.items)
    next = answer.next
  } while (next !== null && pages < 50)
  return { pages, items }
}

async function bulk(userId: number, count: number, book = 'gone-book') {
  await raw`
    insert into highlights
      (user_id, book_slug, chapter, page, start_offset, end_offset, exact, prefix, suffix, color)
    select ${userId}, ${book}, 'chapter-1', 1, 0, 4, 'Text ' || n, '', '', 'yellow'
    from generate_series(1, ${count}) n`
}

describe('GET /api/v1/highlights', () => {
  it('pages through 250 highlights in order with cursor and limit, each once, the last page ending next: null', async () => {
    const { user, token } = await apiReader()
    await bulk(user.id, 250)
    const { pages, items } = await walk(token, '', 100)
    expect(pages).toBe(3)
    expect(items).toHaveLength(250)
    expect(new Set(items.map((item) => item.id)).size).toBe(250)
    const order = await raw<{ id: string }[]>`select id from highlights order by updated_at, id`
    expect(items.map((item) => item.id)).toEqual(order.map((row) => row.id))
    expect((await page(token)).items).toHaveLength(100)
  })

  it('answers each highlight resolved to its page, with an absolute link, as the Highlights page shows it', async () => {
    const { user, token } = await apiReader()
    const pride = await openTextBook(null, null, 'pride-and-prejudice')
    const first = (await pride?.pages())?.find((p) => p.chapterSlug === 'chapter-1' && p.page === 1)
    const exact = first?.text.slice(0, 40) ?? ''
    const [row] = await raw<{ id: string; created_at: Date; updated_at: Date }[]>`
      insert into highlights
        (user_id, book_slug, chapter, page, start_offset, end_offset, exact, prefix, suffix, color, note, tags)
      values (${user.id}, 'pride-and-prejudice', 'chapter-1', 1, 0, 40, ${exact}, '', ${first?.text.slice(40, 72) ?? ''},
        'blue', 'A note', '{stoicism,quotes}')
      returning id, created_at, updated_at`
    const { items, next } = await page(token)
    expect(next).toBeNull()
    expect(items).toEqual([
      {
        id: row?.id,
        book: 'pride-and-prejudice',
        bookTitle: 'Pride and Prejudice',
        text: exact,
        note: 'A note',
        tags: ['stoicism', 'quotes'],
        color: 'blue',
        chapterTitle: 'Chapter 1',
        label: 'Ch. 1 · p. 1',
        url: `${origin}/read/pride-and-prejudice/chapter-1#highlight-${row?.id}`,
        createdAt: row?.created_at.toISOString(),
        updatedAt: row?.updated_at.toISOString(),
      },
    ])
  })

  it('keeps the text of a highlight on a book the reader can no longer open, with no link', async () => {
    const { user, token } = await apiReader()
    await bulk(user.id, 1)
    const [item] = (await page(token)).items
    expect(item).toMatchObject({
      book: 'gone-book',
      bookTitle: 'A book no longer in the library',
      text: 'Text 1',
      tags: [],
      chapterTitle: null,
      label: null,
      url: null,
    })
  })

  it('answers only highlights changed after updatedAfter, an edited one moving to the end, and nothing new when asked again with the newest updatedAt seen', async () => {
    const { user, token } = await apiReader()
    await bulk(user.id, 3)
    const [oldest] = await raw<{ id: string }[]>`select id from highlights order by updated_at, id limit 1`
    if (!oldest) throw new Error('no highlights')
    await raw`update highlights set updated_at = '2026-01-01T00:00:00Z'`
    await raw`update highlights set note = 'Edited', updated_at = '2026-06-01T00:00:00.000123Z' where id = ${oldest.id}`
    const after = await page(token, '?updatedAfter=2026-03-01T00:00:00Z')
    expect(after.items.map((item) => [item.id, item.note])).toEqual([[oldest.id, 'Edited']])
    const all = await page(token)
    expect(all.items.at(-1)?.id).toBe(oldest.id)
    expect(all.items.at(-1)?.updatedAt).toBe('2026-06-01T00:00:00.000Z')
    const seen = all.items.at(-1)?.updatedAt ?? ''
    expect((await page(token, `?updatedAfter=${seen}`)).items).toEqual([])
  })

  it('pages rows that share a time by id, so none repeats or goes missing', async () => {
    const { user, token } = await apiReader()
    await bulk(user.id, 7)
    await raw`update highlights set updated_at = '2026-01-01T00:00:00.123456Z'`
    const { pages, items } = await walk(token, '', 2)
    expect(pages).toBe(4)
    expect(new Set(items.map((item) => item.id)).size).toBe(7)
  })

  it('answers one book’s highlights with book', async () => {
    const { user, token } = await apiReader()
    const mine = await readyEbook(raw, user.id)
    await bulk(user.id, 2)
    await raw`
      insert into highlights
        (user_id, user_book_id, chapter, page, start_offset, end_offset, exact, prefix, suffix, color)
      values (${user.id}, ${mine}, 'one', 1, 0, 4, 'Once', '', '.', 'green')`
    const { items } = await page(token, `?book=${privateBookSlug(mine)}`)
    expect(items.map((item) => [item.book, item.bookTitle, item.text, item.label])).toEqual([
      [privateBookSlug(mine), 'Read', 'Once', 'Ch. 1 · p. 1'],
    ])
    expect((await page(token, '?book=no-such-book')).items).toEqual([])
  })

  it('never shows another reader’s highlights', async () => {
    const { token } = await apiReader()
    const other = await apiReader()
    await bulk(other.user.id, 5)
    expect(await page(token)).toEqual({ items: [], next: null })
  })

  it('answers 400 invalid for an unknown parameter or a bad value', async () => {
    const { token } = await apiReader()
    for (const query of ['?limit=0', '?limit=201', '?cursor=nope', '?updatedAfter=today', '?book=Bad Slug', '?x=1'])
      expect(await read(await handleHighlights(get(`/api/v1/highlights${query}`, { bearer: token }))), query).toEqual([
        400,
        { error: 'invalid' },
      ])
  })
})
