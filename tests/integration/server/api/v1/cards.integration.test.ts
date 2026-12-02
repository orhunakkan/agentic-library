import { afterAll, beforeEach, describe, expect } from 'vitest'
import { resetApiPacing } from '~/server/api/pacing'
import { handleCards } from '~/server/api/v1/cards'
import { closeDb } from '~/server/db'
import type { ApiCard, ApiPage } from '~/shared/api/v1'
import { privateBookSlug } from '~/shared/content/book-slug'
import { apiReader, get, origin, read } from '../../../../support/server/api'
import { readyEbook } from '../../../../support/server/audiobooks'
import { it, raw } from '../../../../support/server/db-test'

afterAll(async () => {
  await closeDb()
})

beforeEach(resetApiPacing)

async function page(token: string, query = ''): Promise<ApiPage<ApiCard>> {
  const response = await handleCards(get(`/api/v1/cards${query}`, { bearer: token }))
  expect(response.status, query).toBe(200)
  return (await response.json()) as ApiPage<ApiCard>
}

async function bulk(userId: number, count: number, book = 'pride-and-prejudice') {
  await raw`
    insert into flashcards (user_id, book_slug, chapter, page, front, back, origin)
    select ${userId}, ${book}, 'chapter-1', 1, 'Front ' || n, 'Back ' || n, 'flashcards'
    from generate_series(1, ${count}) n`
}

describe('GET /api/v1/cards', () => {
  it('pages through 250 cards oldest first with cursor and limit, each once', async () => {
    const { user, token } = await apiReader()
    await bulk(user.id, 250)
    const ids: string[] = []
    let next: string | null = null
    let pages = 0
    do {
      const answer = await page(token, `?limit=100${next === null ? '' : `&cursor=${next}`}`)
      ids.push(...answer.items.map((card) => card.id))
      next = answer.next
      pages += 1
    } while (next !== null && pages < 10)
    expect(pages).toBe(3)
    const order = await raw<{ id: string }[]>`select id from flashcards order by created_at, id`
    expect(ids).toEqual(order.map((row) => row.id))
  })

  it('answers each card with its book, schedule and an absolute link to the page it came from', async () => {
    const { user, token } = await apiReader()
    const [card] = await raw<{ id: string; created_at: Date; due_at: Date }[]>`
      insert into flashcards (user_id, book_slug, chapter, page, front, back, origin, box, reviewed_at)
      values (${user.id}, 'pride-and-prejudice', 'chapter-3', 2, 'Who?', 'Mr Bingley', 'quiz', 2,
        '2026-11-29T09:00:00Z')
      returning id, created_at, due_at`
    expect(await page(token)).toEqual({
      items: [
        {
          id: card?.id,
          book: 'pride-and-prejudice',
          bookTitle: 'Pride and Prejudice',
          front: 'Who?',
          back: 'Mr Bingley',
          box: 2,
          dueAt: card?.due_at.toISOString(),
          reviewedAt: '2026-11-29T09:00:00.000Z',
          createdAt: card?.created_at.toISOString(),
          url: `${origin}/read/pride-and-prejudice/chapter-3/2`,
        },
      ],
      next: null,
    })
  })

  it('keeps a card on a book the reader can no longer open, with no link', async () => {
    const { user, token } = await apiReader()
    await bulk(user.id, 1, 'gone-book')
    expect((await page(token)).items[0]).toMatchObject({
      book: 'gone-book',
      bookTitle: 'A book no longer in the library',
      front: 'Front 1',
      url: null,
    })
  })

  it('answers only due cards with due=true, and one book’s cards with book', async () => {
    const { user, token } = await apiReader()
    const mine = await readyEbook(raw, user.id)
    await bulk(user.id, 3)
    await raw`update flashcards set due_at = now() + interval '3 days' where front = 'Front 2'`
    await raw`
      insert into flashcards (user_id, user_book_id, chapter, page, front, back, origin)
      values (${user.id}, ${mine}, 'one', 1, 'Mine', 'Yes', 'flashcards')`
    const due = await page(token, '?due=true')
    expect(due.items.map((card) => card.front).sort()).toEqual(['Front 1', 'Front 3', 'Mine'])
    expect((await page(token, '?due=false')).items).toHaveLength(4)
    const one = await page(token, `?book=${privateBookSlug(mine)}`)
    expect(one.items.map((card) => [card.front, card.bookTitle, card.url])).toEqual([
      ['Mine', 'Read', `${origin}/read/${privateBookSlug(mine)}/one`],
    ])
  })

  it('never shows another reader’s cards', async () => {
    const { token } = await apiReader()
    const other = await apiReader()
    await bulk(other.user.id, 4)
    expect(await page(token)).toEqual({ items: [], next: null })
  })

  it('answers 400 invalid for an unknown parameter or a bad value', async () => {
    const { token } = await apiReader()
    for (const query of ['?due=yes', '?limit=0', '?cursor=x', '?updatedAfter=2026-01-01T00:00:00Z'])
      expect(await read(await handleCards(get(`/api/v1/cards${query}`, { bearer: token }))), query).toEqual([
        400,
        { error: 'invalid' },
      ])
  })
})
