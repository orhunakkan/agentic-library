import { afterAll, describe, expect } from 'vitest'
import { type BookRef, refFor } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import {
  deleteBookResults,
  findResult,
  listResults,
  type NewQuizResult,
  RESULTS_PER_BOOK,
  RESULTS_PER_USER,
  saveResult,
} from '~/server/quizzes/store'
import { deleteBook } from '~/server/user-books'
import type { QuizResultQuestion } from '~/shared/quizzes/contract'
import { readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { privateRef } from '../../../support/server/refs'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

let users = 0
const newUser = () => testUser(db(), `quizzes-${++users}`, null)

const PROPHET: BookRef = refFor('the-prophet')
const EMMA: BookRef = refFor('emma')

const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const asked = (picked: 0 | 1 | 2 | 3, n = 1): QuizResultQuestion => ({
  question: `Question ${n}?`,
  choices: ['Right', 'Wrong one', 'Wrong two', 'Wrong three'],
  answer: 0,
  picked,
  why: 'Because the page says so.',
})

const written = {
  given: 'An answer',
  markedBy: 'reader' as const,
  feedback: null,
  why: 'Because the page says so.',
}

const result = (n: number, extra: Partial<NewQuizResult> = {}): NewQuizResult => ({
  id: idOf(n),
  chapter: 'on-love',
  page: 2,
  chapterIndex: 1,
  span: 'chapter',
  questions: [asked(0, 1), asked(2, 2), asked(0, 3)],
  followUpOf: null,
  ...extra,
})

async function saved(userId: number, book: BookRef, row: NewQuizResult) {
  const answer = await saveResult(db(), userId, book, row)
  if (typeof answer === 'string') throw new Error(`not saved: ${answer}`)
  return answer
}

describe('saving a result', () => {
  it('saves a finished quiz with its score, and lists and finds it', async () => {
    const user = await newUser()
    const row = await saved(user.id, PROPHET, result(1))
    expect(row).toEqual({
      ...result(1),
      total: 3,
      correct: 2,
      createdAt: expect.any(Date),
    })
    expect(await listResults(db(), user.id, PROPHET)).toEqual([row])
    expect(await findResult(db(), user.id, PROPHET, idOf(1))).toEqual(row)
    expect(await listResults(db(), user.id, EMMA)).toEqual([])
    expect(await findResult(db(), user.id, EMMA, idOf(1))).toBeNull()
    expect(await findResult(db(), user.id, PROPHET, 'not-a-uuid')).toBeNull()
  })

  it('scores a mixed quiz a point a question, whatever its type', async () => {
    const user = await newUser()
    const questions: QuizResultQuestion[] = [
      asked(0, 1),
      { ...written, kind: 'blank', question: 'She lives at ____.', accepted: ['Hartfield'], right: true },
      { ...written, kind: 'short', question: 'Why?', expected: 'To improve her.', points: ['Improve'], right: false },
    ]
    const row = await saved(user.id, PROPHET, result(1, { questions }))
    expect(row).toMatchObject({ total: 3, correct: 2 })
    expect(await listResults(db(), user.id, PROPHET)).toEqual([row])
  })

  it('updates the questions and score when the same id is saved again, keeping one row and its date', async () => {
    const user = await newUser()
    const first = await saved(user.id, PROPHET, result(1))
    const questions = [asked(0, 1), asked(0, 2), asked(0, 3), asked(1, 4)]
    const again = await saved(user.id, PROPHET, result(1, { questions, page: 1 }))
    expect(again).toEqual({ ...first, questions, total: 4, correct: 3 })
    expect(await listResults(db(), user.id, PROPHET)).toEqual([again])
  })

  it('answers taken for an id held by another reader or another book', async () => {
    const user = await newUser()
    const other = await newUser()
    await saved(other.id, PROPHET, result(1))
    expect(await saveResult(db(), user.id, PROPHET, result(1))).toBe('taken')
    await saved(user.id, PROPHET, result(2))
    expect(await saveResult(db(), user.id, EMMA, result(2))).toBe('taken')
    expect(await listResults(db(), user.id, EMMA)).toEqual([])
  })

  it('lists the newest first', async () => {
    const user = await newUser()
    await saved(user.id, PROPHET, result(1))
    await saved(user.id, PROPHET, result(2))
    await raw`update quiz_results set created_at = now() - interval '1 day' where id = ${idOf(2)}`
    expect((await listResults(db(), user.id, PROPHET)).map((r) => r.id)).toEqual([idOf(1), idOf(2)])
  })

  it('keeps a paged book’s place as a printed page with no chapter', async () => {
    const user = await newUser()
    const row = await saved(user.id, PROPHET, result(1, { chapter: null, page: 214, chapterIndex: 4, span: 'two' }))
    expect(row).toMatchObject({ chapter: null, page: 214, chapterIndex: 4, span: 'two' })
  })

  it('won’t save to, list or delete another reader’s private book', async () => {
    const owner = await newUser()
    const user = await newUser()
    const book = privateRef(await readyEbook(raw, owner.id))
    expect(await saveResult(db(), user.id, book, result(1))).toBe('missing')
    await saved(owner.id, book, result(2))
    expect(await listResults(db(), user.id, book)).toEqual([])
    expect(await findResult(db(), user.id, book, idOf(2))).toBeNull()
    expect(await deleteBookResults(db(), user.id, book)).toBe(0)
    expect(await raw`select id from quiz_results`).toEqual([{ id: idOf(2) }])
  })

  it('leaves out a stored row whose questions no longer read', async () => {
    const user = await newUser()
    await saved(user.id, PROPHET, result(1))
    await raw`update quiz_results set questions = '[{"question": 1}]'::jsonb`
    expect(await listResults(db(), user.id, PROPHET)).toEqual([])
    expect(await findResult(db(), user.id, PROPHET, idOf(1))).toBeNull()
  })
})

describe('a follow-up', () => {
  it('links to the quiz it followed, which must be the reader’s in this book', async () => {
    const user = await newUser()
    const other = await newUser()
    await saved(user.id, PROPHET, result(1))
    await saved(user.id, EMMA, result(2))
    await saved(other.id, PROPHET, result(3))
    expect((await saved(user.id, PROPHET, result(4, { followUpOf: idOf(1) }))).followUpOf).toBe(idOf(1))
    expect((await saved(user.id, PROPHET, result(5, { followUpOf: idOf(2) }))).followUpOf).toBeNull()
    expect((await saved(user.id, PROPHET, result(6, { followUpOf: idOf(3) }))).followUpOf).toBeNull()
    expect((await saved(user.id, PROPHET, result(7, { followUpOf: idOf(99) }))).followUpOf).toBeNull()
  })

  it('loses its link, not itself, when the quiz it followed is deleted', async () => {
    const user = await newUser()
    await saved(user.id, PROPHET, result(1))
    await saved(user.id, PROPHET, result(2, { followUpOf: idOf(1) }))
    await raw`delete from quiz_results where id = ${idOf(1)}`
    expect(await findResult(db(), user.id, PROPHET, idOf(2))).toMatchObject({ followUpOf: null })
  })
})

describe('the caps', () => {
  it('drop the oldest result past RESULTS_PER_BOOK in the book', async () => {
    const user = await newUser()
    expect(RESULTS_PER_BOOK).toBe(200)
    await raw`
      insert into quiz_results (id, user_id, book_slug, chapter, page, chapter_index, span, total, correct, questions,
        created_at)
      select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, ${user.id}, 'the-prophet', 'on-love', 1, 0,
        'chapter', 1, 1, '[]'::jsonb, now() - (n || ' hours')::interval
      from generate_series(1, ${RESULTS_PER_BOOK}) n`
    await saved(user.id, EMMA, result(900))
    await saved(user.id, PROPHET, result(901))
    const [kept] = await raw<{ n: string }[]>`
      select count(*) as n from quiz_results where user_id = ${user.id} and book_slug = 'the-prophet'`
    expect(Number(kept?.n)).toBe(RESULTS_PER_BOOK)
    expect(await raw`select 1 from quiz_results where id = ${idOf(RESULTS_PER_BOOK)}`).toHaveLength(0)
    expect(await raw`select 1 from quiz_results where id = ${idOf(RESULTS_PER_BOOK - 1)}`).toHaveLength(1)
    expect(await listResults(db(), user.id, EMMA)).toHaveLength(1)
  })

  it('then drop the oldest past RESULTS_PER_USER in the account', async () => {
    const user = await newUser()
    const other = await newUser()
    expect(RESULTS_PER_USER).toBe(5_000)
    await raw`
      insert into quiz_results (id, user_id, book_slug, chapter, page, chapter_index, span, total, correct, questions,
        created_at)
      select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, ${user.id}, 'book-' || (n % 50), 'one', 1,
        0, 'chapter', 1, 1, '[]'::jsonb, now() - (n || ' minutes')::interval
      from generate_series(1, ${RESULTS_PER_USER}) n`
    await saved(other.id, PROPHET, result(9_000))
    await saved(user.id, PROPHET, result(9_001))
    const [count] = await raw<{ n: string }[]>`select count(*) as n from quiz_results where user_id = ${user.id}`
    expect(Number(count?.n)).toBe(RESULTS_PER_USER)
    expect(await raw`select 1 from quiz_results where id = ${idOf(RESULTS_PER_USER)}`).toHaveLength(0)
    expect(await raw`select 1 from quiz_results where id = ${idOf(RESULTS_PER_USER - 1)}`).toHaveLength(1)
    expect(await raw`select 1 from quiz_results where id = ${idOf(9_000)}`).toHaveLength(1)
  })
})

describe('deleting', () => {
  it('deletes the reader’s results in one book, answering how many', async () => {
    const user = await newUser()
    const other = await newUser()
    await saved(user.id, PROPHET, result(1))
    await saved(user.id, PROPHET, result(2))
    await saved(user.id, EMMA, result(3))
    await saved(other.id, PROPHET, result(4))
    expect(await deleteBookResults(db(), user.id, PROPHET)).toBe(2)
    expect((await raw<{ id: string }[]>`select id from quiz_results order by id`).map((r) => r.id)).toEqual([
      idOf(3),
      idOf(4),
    ])
  })

  it('a private book deletes its results, and the user deletes the rest', async () => {
    const user = await newUser()
    const book = privateRef(await readyEbook(raw, user.id))
    await saved(user.id, book, result(1))
    await saved(user.id, PROPHET, result(2))
    await deleteBook(db(), user.id, book.userBookId)
    expect(await raw`select id from quiz_results`).toEqual([{ id: idOf(2) }])
    await raw`delete from users where id = ${user.id}`
    expect(await raw`select 1 from quiz_results`).toHaveLength(0)
  })
})
