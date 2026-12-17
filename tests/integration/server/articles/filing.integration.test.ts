import { afterAll, describe, expect } from 'vitest'
import { saveKey } from '~/server/api-keys'
import { filedShelves, fileSuggested, setFileArticles, unshelveArticle } from '~/server/articles/filing'
import { runSummary } from '~/server/articles/summary'
import { dismissShelves, setSummariseArticles } from '~/server/articles/summary-changes'
import { refFor } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import { createShelf, deleteShelf, listShelves, renameShelf } from '~/server/shelves/store'
import { finishImport, startImport, storeChapter } from '~/server/user-books'
import { privateBookSlug } from '~/shared/content/book-slug'
import { NO_DETAILS } from '~/shared/import/details'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { shelfNameKey } from '~/shared/shelves/shelves'
import type { SmartRules } from '~/shared/shelves/smart-rules'
import { anthropicKey, anthropicStub } from '../../../stubs/anthropic-stub'
import { it, raw } from '../../../support/server/db-test'
import { newReader } from '../../../support/server/users'

const db = () => getDb()
const NOWHERE = '6f1c0000-0000-4000-8000-000000000000'

afterAll(async () => {
  await closeDb()
})

/** A reader with a Claude key and these settings; by default both are on. */
async function reader({ summaries = true, filing = true } = {}) {
  const { id } = await newReader(db())
  await saveKey(db(), id, 'anthropic', anthropicKey())
  await raw`update users set summarise_articles = ${summaries}, file_articles = ${filing} where id = ${id}`
  return id
}

let articles = 0
/** Saves an article for the reader straight through the store, so nothing schedules its summary. */
async function savedArticle(userId: number, suggested: string[] = []) {
  const title = 'A long read'
  const book = { title, author: 'news.test', language: 'en', chapterCount: 1, details: NO_DETAILS }
  const url = `https://news.test/${++articles}`
  const started = await startImport(db(), userId, book, new Date(), DEFAULT_LIMITS, { url })
  if (!started.ok) throw new Error('refused')
  await storeChapter(db(), userId, started.id, 0, { title, pages: ['<p>One two three.</p>'] }, DEFAULT_LIMITS)
  expect(await finishImport(db(), userId, started.id, null)).toBe('ok')
  await raw`update user_books set suggested_shelves = ${suggested}::text[] where id = ${started.id}`
  return started.id
}

async function shelf(userId: number, name: string, articleId: string | null = null, rules: SmartRules | null = null) {
  const book = articleId && refFor(privateBookSlug(articleId))
  const made = await createShelf(db(), userId, { name, key: shelfNameKey(name) }, book || null, rules)
  if (typeof made === 'string') throw new Error(made)
  return made.id
}

const shelvesOf = async (userId: number) =>
  (await listShelves(db(), userId)).map((one) => [one.name, one.books.map((book) => book.userBookId)]).sort()

const suggestedFor = async (id: string) =>
  (await raw<{ suggested_shelves: string[] }[]>`select suggested_shelves from user_books where id = ${id}`)[0]
    ?.suggested_shelves

const filingOf = async (userId: number) =>
  (await raw<{ file_articles: boolean }[]>`select file_articles from users where id = ${userId}`)[0]?.file_articles

/** A model that answers once `before` has run, as something the reader does while it is at work. */
const answering = (before: () => Promise<unknown> = async () => {}) =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    await before()
    return anthropicStub(new Request(input, init))
  }) as typeof globalThis.fetch

describe('runSummary with filing on', () => {
  it('puts the article on the suggested shelf the reader has, and leaves a new one suggested and not made', async () => {
    const userId = await reader()
    const history = await shelf(userId, 'History')
    const id = await savedArticle(userId)
    expect(await runSummary(db(), userId, id, { fetch: answering() })).toBe('summarised')
    expect(await shelvesOf(userId)).toEqual([['History', [id]]])
    expect(await suggestedFor(id)).toEqual(['Stub shelf'])
    expect(await filedShelves(db(), userId)).toEqual(new Map([[id, [{ id: history, name: 'History' }]]]))
  })

  it('files nothing while filing is off', async () => {
    const userId = await reader({ filing: false })
    await shelf(userId, 'History')
    const id = await savedArticle(userId)
    expect(await runSummary(db(), userId, id, { fetch: answering() })).toBe('summarised')
    expect(await shelvesOf(userId)).toEqual([['History', []]])
    expect(await suggestedFor(id)).toEqual(['History', 'Stub shelf'])
  })

  it('files nothing when filing is turned off while the model is answering', async () => {
    const userId = await reader()
    await shelf(userId, 'History')
    const id = await savedArticle(userId)
    const fetch = answering(() => setFileArticles(db(), userId, false))
    expect(await runSummary(db(), userId, id, { fetch })).toBe('summarised')
    expect(await shelvesOf(userId)).toEqual([['History', []]])
    expect(await suggestedFor(id)).toEqual(['History', 'Stub shelf'])
  })

  it('files nothing for an article another run has taken over', async () => {
    const userId = await reader()
    await shelf(userId, 'History')
    const id = await savedArticle(userId, ['History'])
    const fetch = answering(
      () => raw`update user_books set summary_leased_until = now() + interval '1 hour' where id = ${id}`,
    )
    await runSummary(db(), userId, id, { fetch })
    expect(await shelvesOf(userId)).toEqual([['History', []]])
  })
})

describe('fileSuggested', () => {
  it('files nothing from a list dismissed before it', async () => {
    const userId = await reader()
    await shelf(userId, 'History')
    const id = await savedArticle(userId, ['History'])
    await dismissShelves(db(), userId, id)
    expect(await fileSuggested(db(), userId, id)).toBe(0)
    expect(await shelvesOf(userId)).toEqual([['History', []]])
  })

  it('needs both settings on', async () => {
    const userId = await reader({ summaries: false })
    await shelf(userId, 'History')
    const id = await savedArticle(userId, ['History'])
    expect(await fileSuggested(db(), userId, id)).toBe(0)
    expect(await suggestedFor(id)).toEqual(['History'])
  })

  it('puts the article on every suggested shelf the reader has, keeping the rest in order', async () => {
    const userId = await reader()
    for (const name of ['History', 'Trade']) await shelf(userId, name)
    const id = await savedArticle(userId, ['Tea', 'History', 'Ships', 'Trade'])
    expect(await fileSuggested(db(), userId, id)).toBe(2)
    expect(await shelvesOf(userId)).toEqual([
      ['History', [id]],
      ['Trade', [id]],
    ])
    expect(await suggestedFor(id)).toEqual(['Tea', 'Ships'])
  })

  it('files no book, and no other reader’s article', async () => {
    const userId = await reader()
    const other = await reader()
    for (const one of [userId, other]) await shelf(one, 'History')
    const theirs = await savedArticle(other, ['History'])
    const book = await savedArticle(userId, ['History'])
    await raw`update user_books set article_url = null where id = ${book}`
    for (const id of [theirs, book, NOWHERE]) expect(await fileSuggested(db(), userId, id)).toBe(0)
    expect(await shelvesOf(userId)).toEqual([['History', []]])
    expect(await shelvesOf(other)).toEqual([['History', []]])
  })
})

describe('unshelveArticle', () => {
  it('takes off what the model filed, once, without suggesting it again', async () => {
    const userId = await reader()
    const history = await shelf(userId, 'History')
    const id = await savedArticle(userId, ['History'])
    await fileSuggested(db(), userId, id)
    expect(await unshelveArticle(db(), userId, id, history)).toBe(true)
    expect(await unshelveArticle(db(), userId, id, history)).toBe(false)
    expect(await shelvesOf(userId)).toEqual([['History', []]])
    expect(await suggestedFor(id)).toEqual([])
  })

  it('never takes off what the reader put there, nor another reader’s', async () => {
    const userId = await reader()
    const id = await savedArticle(userId, ['History'])
    const history = await shelf(userId, 'History', id)
    expect(await fileSuggested(db(), userId, id)).toBe(1)
    expect(await unshelveArticle(db(), userId, id, history)).toBe(false)
    expect(await filedShelves(db(), userId)).toEqual(new Map())

    const other = await reader()
    const trade = await shelf(other, 'Trade')
    const theirs = await savedArticle(other, ['Trade'])
    await fileSuggested(db(), other, theirs)
    expect(await unshelveArticle(db(), userId, theirs, trade)).toBe(false)
    expect(await shelvesOf(userId)).toEqual([['History', [id]]])
    expect(await shelvesOf(other)).toEqual([['Trade', [theirs]]])
  })
})

describe('filedShelves', () => {
  it('lists each article’s by their names now, in the order shelves are shown, without a deleted one', async () => {
    const userId = await reader()
    const names = ['Part 10', 'Gone', 'Part 2', 'Zebra']
    const [ten, gone, two, zebra] = [
      await shelf(userId, 'Part 10'),
      await shelf(userId, 'Gone'),
      await shelf(userId, 'Part 2'),
      await shelf(userId, 'Zebra'),
    ]
    const [first, second] = [await savedArticle(userId, names), await savedArticle(userId, ['Part 2'])]
    for (const id of [first, second]) await fileSuggested(db(), userId, id)
    await renameShelf(db(), userId, zebra, { name: 'Apes', key: 'apes' })
    await deleteShelf(db(), userId, gone)
    expect(await filedShelves(db(), userId)).toEqual(
      new Map([
        [
          first,
          [
            { id: zebra, name: 'Apes' },
            { id: two, name: 'Part 2' },
            { id: ten, name: 'Part 10' },
          ],
        ],
        [second, [{ id: two, name: 'Part 2' }]],
      ]),
    )
    expect(await filedShelves(db(), await reader())).toEqual(new Map())
  })
})

describe('setFileArticles', () => {
  it('turns on only with summaries on, and says whether it changed', async () => {
    const userId = await reader({ summaries: false, filing: false })
    expect(await setFileArticles(db(), userId, true)).toBe('summaries-off')
    expect(await filingOf(userId)).toBe(false)
    expect(await setFileArticles(db(), userId, false)).toEqual({ changed: false })
    await setSummariseArticles(db(), userId, true)
    expect(await filingOf(userId)).toBe(false)
    expect(await setFileArticles(db(), userId, true)).toEqual({ changed: true })
    expect(await setFileArticles(db(), userId, true)).toEqual({ changed: false })
    expect(await filingOf(userId)).toBe(true)
    expect(await setFileArticles(db(), userId, false)).toEqual({ changed: true })
    expect(await filingOf(userId)).toBe(false)
  })

  it('goes off with summaries, and stays off when they are turned on again', async () => {
    const userId = await reader()
    await setSummariseArticles(db(), userId, true)
    expect(await filingOf(userId)).toBe(true)
    await setSummariseArticles(db(), userId, false)
    expect(await filingOf(userId)).toBe(false)
    await setSummariseArticles(db(), userId, true)
    expect(await filingOf(userId)).toBe(false)
  })

  it('doesn’t come back from what the previous release left on with summaries off', async () => {
    const userId = await reader({ summaries: false, filing: true })
    await setSummariseArticles(db(), userId, true)
    expect(await filingOf(userId)).toBe(false)
  })
})
