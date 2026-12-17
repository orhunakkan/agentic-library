import { afterAll, describe, expect } from 'vitest'
import { closeDb, getDb } from '~/server/db'
import { fileOnShelf } from '~/server/shelves/file'
import { createShelf, listShelves } from '~/server/shelves/store'
import { refFor } from '~/shared/content/book-slug'
import { MAX_SHELF_BOOKS_PER_USER, MAX_SHELVES_PER_USER, shelfNameKey } from '~/shared/shelves/shelves'
import type { SmartRules } from '~/shared/shelves/smart-rules'
import { it, raw } from '../../../support/server/db-test'
import { privateRef } from '../../../support/server/refs'
import { newReader } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const PRIDE = refFor('pride-and-prejudice')
const CODE_BOOK = refFor('fixture-code-book')

async function ownBook(userId: number, title: string) {
  const [book] = await raw<{ id: string }[]>`
    insert into user_books (user_id, title, author, language, status, chapter_count, ready_at)
    values (${userId}, ${title}, 'Ada', 'en', 'ready', 1, now()) returning id`
  return privateRef(book?.id ?? '')
}

async function shelf(userId: number, name: string, rules: SmartRules | null = null): Promise<string> {
  const made = await createShelf(db(), userId, { name, key: shelfNameKey(name) }, null, rules)
  if (typeof made === 'string') throw new Error(made)
  return made.id
}

const names = async (userId: number) => (await listShelves(db(), userId)).map((one) => one.name)

describe('fileOnShelf', () => {
  it('puts several books on a shelf of that name in any case, and counts those it added', async () => {
    const { id: userId } = await newReader(db())
    const mine = await ownBook(userId, 'Mine')
    await shelf(userId, 'History')
    expect(await fileOnShelf(db(), userId, [PRIDE], 'history')).toEqual({ added: 1 })
    expect(await fileOnShelf(db(), userId, [PRIDE, CODE_BOOK, mine], 'HISTORY')).toEqual({ added: 2 })
    const [history, ...others] = await listShelves(db(), userId)
    expect(others).toEqual([])
    expect(history?.name).toBe('History')
    expect(history?.books).toHaveLength(3)
  })

  it('makes a shelf with the books when the reader has none of that name', async () => {
    const { id: userId } = await newReader(db())
    const mine = await ownBook(userId, 'Mine')
    expect(await fileOnShelf(db(), userId, [mine, PRIDE], 'Trade')).toEqual({ added: 2 })
    expect(await listShelves(db(), userId)).toMatchObject([{ name: 'Trade', rules: null }])
  })

  it('leaves no empty shelf when none of the books is the reader’s', async () => {
    const { id: userId } = await newReader(db())
    const { id: other } = await newReader(db())
    expect(await fileOnShelf(db(), userId, [await ownBook(other, 'Theirs')], 'Trade')).toEqual({ added: 0 })
    expect(await names(userId)).toEqual([])
  })

  it('adds nothing to a smart shelf', async () => {
    const { id: userId } = await newReader(db())
    await shelf(userId, 'Finished', { statuses: ['finished'] })
    expect(await fileOnShelf(db(), userId, [PRIDE], 'finished')).toBe('smart-shelf')
  })

  it('refuses at the limit of shelves, and at the limit of books leaves no empty shelf', async () => {
    const { id: userId } = await newReader(db())
    const filler = await shelf(userId, 'Filler')
    await raw`
      insert into shelf_books (shelf_id, user_id, book_slug)
      select ${filler}, ${userId}, 'book-' || g from generate_series(1, ${MAX_SHELF_BOOKS_PER_USER - 1}) g`
    expect(await fileOnShelf(db(), userId, [PRIDE, CODE_BOOK], 'Trade')).toBe('limit-books')
    expect(await names(userId)).toEqual(['Filler'])
    await raw`
      insert into shelves (user_id, name, name_key)
      select ${userId}, 'Shelf ' || g, 'shelf ' || g from generate_series(1, ${MAX_SHELVES_PER_USER - 1}) g`
    expect(await fileOnShelf(db(), userId, [PRIDE], 'Trade')).toBe('limit-shelves')
  })

  it('puts the books on one shelf when asked several times at once, and never deletes what another call filled', async () => {
    for (let round = 0; round < 5; round++) {
      const { id: userId } = await newReader(db())
      const results = await Promise.all([1, 2, 3].map(() => fileOnShelf(db(), userId, [PRIDE, CODE_BOOK], 'Trade')))
      expect(results.map((filed) => (typeof filed === 'string' ? filed : filed.added)).sort()).toEqual([0, 0, 2])
      const shelves = await listShelves(db(), userId)
      expect(shelves).toHaveLength(1)
      expect(shelves[0]?.books).toHaveLength(2)
    }
  })
})
