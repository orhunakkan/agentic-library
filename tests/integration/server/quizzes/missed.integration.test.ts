import { afterAll, describe, expect } from 'vitest'
import { openAskBook } from '~/server/ask/ask'
import { refFor } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import { missedInBook } from '~/server/quizzes/missed'
import { saveResult } from '~/server/quizzes/store'
import type { QuizResultQuestion } from '~/shared/quizzes/contract'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const PRIDE = refFor('pride-and-prejudice')
const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

let users = 0
async function setUp() {
  const user = await testUser(db(), `misser-${++users}`, null)
  const opened = await openAskBook(db(), user.id, 'pride-and-prejudice')
  if (!opened) throw new Error('no book')
  const { text } = opened
  /** The first page of a chapter, counted from 1. */
  const pageOf = (chapter: number) => text.chapters[chapter - 1]?.firstPage ?? -1
  return { user, text, pageOf, missed: (readerPage: number) => missedInBook(db(), user.id, text, PRIDE, readerPage) }
}

const choice = (question: string, right: boolean): QuizResultQuestion => ({
  question,
  choices: ['Right', 'Wrong', 'Wrong too', 'Wrong also'],
  answer: 0,
  picked: right ? 0 : 1,
  why: `Why ${question}`,
})

/** Keeps a result asked on page 1 of a chapter, made `hoursAgo`. */
async function keep(userId: number, n: number, chapter: number, questions: QuizResultQuestion[], hoursAgo: number) {
  const saved = await saveResult(db(), userId, PRIDE, {
    id: idOf(n),
    chapter: `chapter-${chapter}`,
    page: 1,
    chapterIndex: chapter - 1,
    span: 'chapter',
    questions,
    followUpOf: null,
  })
  expect(saved).toMatchObject({ id: idOf(n) })
  await raw`update quiz_results set created_at = now() - ${`${hoursAgo} hours`}::interval where id = ${idOf(n)}`
}

describe('missedInBook', () => {
  it('lists what is still missed in each chapter’s newest result, in reading order, with the reader’s answer', async () => {
    const { user, pageOf, missed } = await setUp()
    await keep(user.id, 1, 2, [choice('old?', false)], 5)
    await keep(user.id, 2, 2, [choice('learnt?', true), choice('still?', false)], 4)
    const written = { why: 'The page says so.', feedback: null, right: false, markedBy: 'reader' as const }
    await keep(
      user.id,
      3,
      1,
      [
        { ...written, kind: 'blank', question: 'He is ____.', accepted: ['proud', 'haughty'], given: 'kind' },
        { ...written, kind: 'short', question: 'Why?', expected: 'For money.', points: ['Money'], given: '' },
      ],
      1,
    )
    const chapter = (n: number) => expect.stringContaining(`Chapter ${n}`)
    expect(await missed(pageOf(3))).toEqual([
      { chapter: chapter(1), question: 'He is ____.', given: 'kind', rightAnswer: 'proud', why: 'The page says so.' },
      { chapter: chapter(1), question: 'Why?', given: '', rightAnswer: 'For money.', why: 'The page says so.' },
      { chapter: chapter(2), question: 'still?', given: 'Wrong', rightAnswer: 'Right', why: 'Why still?' },
    ])
  })

  it('leaves out a chapter whose newest result is past the reader’s page, and another reader’s', async () => {
    const { user, pageOf, missed } = await setUp()
    const other = await setUp()
    await keep(user.id, 1, 1, [choice('one?', false)], 3)
    await keep(user.id, 2, 3, [choice('three?', false)], 2)
    await keep(other.user.id, 3, 1, [choice('theirs?', false)], 1)
    expect((await missed(pageOf(2))).map((m) => m.question)).toEqual(['one?'])
    expect((await missed(pageOf(3))).map((m) => m.question)).toEqual(['one?', 'three?'])
    expect(await missed(-1)).toEqual([])
  })

  it('answers none when every chapter’s newest result is all right', async () => {
    const { user, pageOf, missed } = await setUp()
    await keep(user.id, 1, 1, [choice('one?', false)], 2)
    await keep(user.id, 2, 1, [choice('one again?', true)], 1)
    expect(await missed(pageOf(3))).toEqual([])
  })

  it('answers 30 at most, from the newest results', async () => {
    const { user, pageOf, missed } = await setUp()
    const ten = (chapter: number) => Array.from({ length: 10 }, (_, i) => choice(`${chapter}.${i}?`, false))
    /** Chapter 1 is the oldest, so it is the one left out but for two questions. */
    await keep(user.id, 1, 1, ten(1), 9)
    await keep(user.id, 2, 2, ten(2), 3)
    await keep(user.id, 3, 3, ten(3), 2)
    await keep(user.id, 4, 4, ten(4).slice(0, 8), 1)
    const listed = (await missed(pageOf(5))).map((m) => m.question)
    expect(listed).toHaveLength(30)
    expect(listed.slice(0, 3)).toEqual(['1.0?', '1.1?', '2.0?'])
    expect(listed.at(-1)).toBe('4.7?')
  })
})
