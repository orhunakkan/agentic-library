import { afterAll, describe, expect } from 'vitest'
import { type BookRef, refFor } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import { deleteGuide, GUIDE_MAX, getGuide, type StudyGuide, saveGuide } from '~/server/quizzes/guides'
import { deleteBookResults, saveResult } from '~/server/quizzes/store'
import { deleteBook } from '~/server/user-books'
import { citationMarker } from '~/shared/ask/events'
import { readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { privateRef } from '../../../support/server/refs'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const PROPHET = refFor('the-prophet')
const EMMA = refFor('emma')

let users = 0
let results = 0

/** A reader with one quiz result in each of these books, without which no guide is kept. */
async function quizzed(...books: BookRef[]) {
  const user = await testUser(db(), `guided-${++users}`, null)
  for (const book of books) await result(user.id, book)
  return user
}

async function result(userId: number, book: BookRef) {
  const saved = await saveResult(db(), userId, book, {
    id: `00000000-0000-4000-8000-${String(++results).padStart(12, '0')}`,
    chapter: 'on-love',
    page: 1,
    chapterIndex: 1,
    span: 'chapter',
    questions: [{ question: 'Q?', choices: ['a', 'b', 'c', 'd'], answer: 0, picked: 1, why: 'So.' }],
    followUpOf: null,
  })
  expect(saved).toMatchObject({ total: 1 })
}

const guide = (over: Partial<StudyGuide> = {}): StudyGuide => ({
  position: { chapter: 'on-love', page: 2 },
  text: `Focus on love.${citationMarker(0)}`,
  citations: [{ pageHref: '/read/the-prophet/on-love/2', label: 'Ch. 2 · p. 2', citedText: 'When love beckons' }],
  writtenAt: new Date('2026-12-14T10:00:00.000Z'),
  ...over,
})

describe('a book’s study guide', () => {
  it('is kept with its citations and the place it goes up to, and replaced by the next', async () => {
    const user = await quizzed(PROPHET)
    expect(await getGuide(db(), user.id, PROPHET)).toBeNull()
    expect(await saveGuide(db(), user.id, PROPHET, guide())).toBe('saved')
    expect(await getGuide(db(), user.id, PROPHET)).toEqual(guide())
    const next = guide({ text: 'Now giving.', citations: [], position: { printedPage: 12 }, writtenAt: new Date() })
    expect(await saveGuide(db(), user.id, PROPHET, next)).toBe('saved')
    expect(await getGuide(db(), user.id, PROPHET)).toEqual(next)
    expect(await raw`select 1 from study_guides where user_id = ${user.id}`).toHaveLength(1)
  })

  it('is each reader’s and each book’s own', async () => {
    const user = await quizzed(PROPHET, EMMA)
    const other = await quizzed(PROPHET)
    await saveGuide(db(), user.id, PROPHET, guide({ text: 'Mine.' }))
    await saveGuide(db(), user.id, EMMA, guide({ text: 'On Emma.' }))
    expect(await getGuide(db(), other.id, PROPHET)).toBeNull()
    expect(await deleteGuide(db(), other.id, PROPHET)).toBe(0)
    expect(await deleteGuide(db(), user.id, PROPHET)).toBe(1)
    expect(await getGuide(db(), user.id, PROPHET)).toBeNull()
    expect(await getGuide(db(), user.id, EMMA)).toMatchObject({ text: 'On Emma.' })
  })

  it('loses what the database can’t hold, and is cut at a word to its longest', async () => {
    const user = await quizzed(PROPHET)
    const broken = { pageHref: '/read/the-prophet/on-love/2', label: 'p\u0000. 2', citedText: 'Cut here \ud83d' }
    await saveGuide(db(), user.id, PROPHET, guide({ text: `A\u0000 ${'word '.repeat(6_000)}`, citations: [broken] }))
    const kept = await getGuide(db(), user.id, PROPHET)
    expect([...(kept?.text ?? '')].length).toBeLessThanOrEqual(GUIDE_MAX)
    expect(kept?.text).toMatch(/^A word .*word…$/)
    expect(kept?.citations).toEqual([{ ...broken, label: 'p. 2', citedText: 'Cut here �' }])
  })

  it('isn’t kept when the book has no quiz results any more, and goes with them', async () => {
    const user = await quizzed(PROPHET, EMMA)
    await saveGuide(db(), user.id, PROPHET, guide())
    await saveGuide(db(), user.id, EMMA, guide())
    expect(await deleteBookResults(db(), user.id, PROPHET)).toBe(1)
    expect(await getGuide(db(), user.id, PROPHET)).toBeNull()
    expect(await getGuide(db(), user.id, EMMA)).not.toBeNull()
    expect(await saveGuide(db(), user.id, PROPHET, guide())).toBe('missing')
    expect(await getGuide(db(), user.id, PROPHET)).toBeNull()
  })

  it('goes with its private book', async () => {
    const user = await quizzed()
    const book = privateRef(await readyEbook(raw, user.id))
    await result(user.id, book)
    expect(await saveGuide(db(), user.id, book, guide())).toBe('saved')
    await deleteBook(db(), user.id, book.userBookId)
    expect(await raw`select 1 from study_guides where user_id = ${user.id}`).toHaveLength(0)
  })

  it('reads without its links when they no longer check out', async () => {
    const user = await quizzed(PROPHET)
    await saveGuide(db(), user.id, PROPHET, guide())
    await raw`update study_guides set citations = '[{"pageHref": "https://evil.example"}]'::jsonb`
    expect(await getGuide(db(), user.id, PROPHET)).toMatchObject({ citations: [] })
  })
})
