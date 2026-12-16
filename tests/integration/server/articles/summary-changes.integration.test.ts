import { afterAll, describe, expect } from 'vitest'
import { dismissShelves, setSummariseArticles, shelveArticle } from '~/server/articles/summary-changes'
import { closeDb, getDb } from '~/server/db'
import { createShelf, listShelves } from '~/server/shelves/store'
import { it, raw } from '../../../support/server/db-test'
import { newReader } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

/** A reader with one ready article, and these shelves suggested for it. */
async function readerWithArticle(suggested: string[] = []) {
  const user = await newReader(db())
  const [article] = await raw<{ id: string }[]>`
    insert into user_books
      (user_id, title, author, language, chapter_count, status, ready_at, article_url, suggested_shelves)
    values (${user.id}, 'A long read', 'a', 'en', 1, 'ready', now(), 'https://a.test/', ${suggested}::text[])
    returning id`
  if (!article) throw new Error('no article')
  return { userId: user.id, id: article.id }
}

describe('setSummariseArticles', () => {
  it('answers what the setting was before', async () => {
    const { userId } = await readerWithArticle()
    expect(await setSummariseArticles(db(), userId, true)).toBe(false)
    expect(await setSummariseArticles(db(), userId, true)).toBe(true)
    expect(await setSummariseArticles(db(), userId, false)).toBe(true)
  })
})

describe('shelveArticle', () => {
  it('makes one shelf, with the article on it once, for a new name pressed twice at once', async () => {
    for (let round = 0; round < 5; round++) {
      const { userId, id } = await readerWithArticle(['Trade'])
      const results = await Promise.all([1, 2, 3].map(() => shelveArticle(db(), userId, id, 'Trade')))
      expect(results).toContain('shelved')
      for (const result of results) expect(['shelved', 'not-suggested']).toContain(result)
      const shelves = await listShelves(db(), userId)
      expect(shelves.map((shelf) => [shelf.name, shelf.books.length])).toEqual([['Trade', 1]])
    }
  })

  it('keeps the reader’s own spelling of a shelf made since the suggestion', async () => {
    const { userId, id } = await readerWithArticle(['TRADE'])
    await createShelf(db(), userId, { name: 'Trade', key: 'trade' }, null)
    expect(await shelveArticle(db(), userId, id, 'TRADE')).toBe('shelved')
    expect((await listShelves(db(), userId)).map((shelf) => [shelf.name, shelf.books.length])).toEqual([['Trade', 1]])
  })
})

describe('dismissShelves', () => {
  it('is true for the reader’s article, with suggestions or without, and false for another’s', async () => {
    const { userId, id } = await readerWithArticle(['Trade'])
    const other = await readerWithArticle()
    expect(await dismissShelves(db(), userId, id)).toBe(true)
    expect(await dismissShelves(db(), userId, id)).toBe(true)
    expect(await dismissShelves(db(), other.userId, id)).toBe(false)
  })
})
