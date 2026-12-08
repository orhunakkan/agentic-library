import { afterAll, describe, expect } from 'vitest'
import { openAskBook } from '~/server/ask/ask'
import { positionAt } from '~/server/ask/context'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { handleQuizResults } from '~/server/quizzes/actions'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { finishImport, startImport, storeChapter } from '~/server/user-books'
import { privateBookSlug } from '~/shared/content/book-slug'
import type { PagePosition } from '~/shared/content/position'
import { NO_DETAILS } from '~/shared/import/details.ts'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import type { QuizResultQuestion } from '~/shared/quizzes/contract'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'

let users = 0
async function signedIn() {
  const user = await testUser(db(), `quizzer-${++users}`, null)
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, cookie: `${cookieName}=${token}` }
}

const TITLES = ['One', 'Two', 'Three']

/** Imports a private book of three chapters, "One" to "Three", each of two pages. */
async function importBook(userId: number) {
  const start = await startImport(
    db(),
    userId,
    { title: 'Quizzed', author: 'Ada', language: 'en', details: NO_DETAILS, chapterCount: TITLES.length },
    new Date(),
    DEFAULT_LIMITS,
  )
  if (!start.ok) throw new Error('could not start')
  for (const [i, title] of TITLES.entries())
    await storeChapter(
      db(),
      userId,
      start.id,
      i,
      { title, pages: [`<p>Page one of ${title}.</p>`, `<p>Page two of ${title}.</p>`] },
      DEFAULT_LIMITS,
    )
  expect(await finishImport(db(), userId, start.id, null)).toBe('ok')
  return privateBookSlug(start.id)
}

/** Page `page` of chapter `chapter`, both counted from 1. */
const at = (chapter: number, page = 1): PagePosition => ({
  chapter: (TITLES[chapter - 1] as string).toLowerCase(),
  page,
})

const post = (cookie: string | null, book: string, body: unknown) =>
  handleQuizResults(
    new Request(`${origin}/account/quizzes/${book}`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    book,
  )

const answer = async (response: Response) => [response.status, await response.json()]

const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const asked = (picked: 0 | 1 | 2 | 3, n = 1): QuizResultQuestion => ({
  question: `Question ${n}?`,
  choices: ['Right', 'Wrong one', 'Wrong two', 'Wrong three'],
  answer: 0,
  picked,
  why: 'The page says so.',
})

/** A save of a quiz of five, of which `right` were answered right. */
const save = (n: number, upTo: PagePosition, right: number, extra: Record<string, unknown> = {}) => ({
  action: 'save',
  id: idOf(n),
  upTo,
  span: 'chapter',
  questions: Array.from({ length: 5 }, (_, i) => asked(i < right ? 0 : 1, i + 1)),
  followUpOf: null,
  ...extra,
})

async function saved(cookie: string, book: string, body: unknown) {
  expect(await answer(await post(cookie, book, body))).toEqual([200, { id: (body as { id: string }).id }])
}

/** The book's page labels, by position, as the list shows them. */
async function labelOf(userId: number, book: string, position: PagePosition) {
  const opened = await openAskBook(db(), userId, book)
  const index = opened?.text.pages.findIndex(
    (_, i) => JSON.stringify(positionAt(opened.text, i)) === JSON.stringify(position),
  )
  return opened?.text.pages[index ?? -1]?.label
}

describe('POST /account/quizzes/<book>', () => {
  it('saves a finished quiz and lists it under its chapter, with the latest score', async () => {
    const { user, cookie } = await signedIn()
    const book = await importBook(user.id)
    await saved(cookie, book, save(1, at(2, 2), 3))
    const [status, listed] = await answer(await post(cookie, book, { action: 'list', position: at(3) }))
    expect(status).toBe(200)
    expect(listed).toEqual({
      state: 'ready',
      chapters: [
        {
          chapterIndex: 1,
          chapterTitle: 'Two',
          attempts: 1,
          latest: {
            id: idOf(1),
            correct: 3,
            total: 5,
            missed: 2,
            createdAt: expect.any(String),
            label: await labelOf(user.id, book, at(2, 2)),
          },
          canFollowUp: true,
        },
      ],
    })
    const [row] = await raw`select chapter, page, chapter_index, span, total, correct from quiz_results`
    expect(row).toEqual({ chapter: 'two', page: 2, chapter_index: 1, span: 'chapter', total: 5, correct: 3 })
  })

  it('groups by chapter in reading order, counts the tries and shows the newest', async () => {
    const { user, cookie } = await signedIn()
    const book = await importBook(user.id)
    await saved(cookie, book, save(1, at(3, 1), 5))
    await saved(cookie, book, save(2, at(1, 1), 1))
    await saved(cookie, book, save(3, at(1, 2), 4))
    await raw`update quiz_results set created_at = now() - interval '1 hour' where id = ${idOf(2)}`
    const [, listed] = await answer(await post(cookie, book, { action: 'list', position: at(3, 2) }))
    expect(
      listed.chapters.map((c: { chapterIndex: number; attempts: number; latest: { id: string } }) => [
        c.chapterIndex,
        c.attempts,
        c.latest.id,
      ]),
    ).toEqual([
      [0, 2, idOf(3)],
      [2, 1, idOf(1)],
    ])
  })

  it('offers a follow-up only when something was missed, at or before the reader’s page', async () => {
    const { user, cookie } = await signedIn()
    const book = await importBook(user.id)
    await saved(cookie, book, save(1, at(1, 2), 5))
    await saved(cookie, book, save(2, at(2, 2), 2))
    const follow = async (position: PagePosition) => {
      const [, listed] = await answer(await post(cookie, book, { action: 'list', position }))
      return listed.chapters.map((c: { canFollowUp: boolean }) => c.canFollowUp)
    }
    expect(await follow(at(2, 2))).toEqual([false, true])
    expect(await follow(at(3, 1))).toEqual([false, true])
    expect(await follow(at(2, 1))).toEqual([false, false])
  })

  it('stores a follow-up’s link only to the reader’s own result in this book', async () => {
    const { user, cookie } = await signedIn()
    const other = await signedIn()
    const book = await importBook(user.id)
    await saved(cookie, book, save(1, at(1, 2), 2))
    await saved(other.cookie, 'pride-and-prejudice', save(2, { chapter: 'chapter-1', page: 1 }, 2))
    await saved(cookie, book, save(3, at(1, 2), 4, { followUpOf: idOf(1) }))
    await saved(cookie, book, save(4, at(1, 2), 4, { followUpOf: idOf(2) }))
    const rows = await raw<{ id: string; follow_up_of: string | null }[]>`
      select id, follow_up_of from quiz_results where id in (${idOf(3)}, ${idOf(4)}) order by id`
    expect(rows).toEqual([
      { id: idOf(3), follow_up_of: idOf(1) },
      { id: idOf(4), follow_up_of: null },
    ])
  })

  it('files a follow-up under the quiz it followed, wherever the reader asked it from', async () => {
    const { user, cookie } = await signedIn()
    const book = await importBook(user.id)
    await saved(cookie, book, save(1, at(1, 2), 2))
    await saved(cookie, book, save(2, at(3, 1), 4, { followUpOf: idOf(1) }))
    const [, listed] = await answer(await post(cookie, book, { action: 'list', position: at(3, 2) }))
    expect(listed.chapters).toEqual([
      expect.objectContaining({ chapterIndex: 0, attempts: 2, latest: expect.objectContaining({ id: idOf(2) }) }),
    ])
    const [row] = await raw`select chapter, page, chapter_index from quiz_results where id = ${idOf(2)}`
    expect(row).toEqual({ chapter: 'one', page: 2, chapter_index: 0 })
  })

  it('leaves out a result whose page is gone after a re-import, and keeps it in the account', async () => {
    const { user, cookie } = await signedIn()
    const book = await importBook(user.id)
    await saved(cookie, book, save(1, at(2, 2), 3))
    await saved(cookie, book, save(2, at(1, 1), 3))
    await raw`update user_book_chapters set pages = ${raw.json(['<p>Only page.</p>'])} where slug = 'two'`
    const [, listed] = await answer(await post(cookie, book, { action: 'list', position: at(3) }))
    expect(listed.chapters.map((c: { chapterIndex: number }) => c.chapterIndex)).toEqual([0])
    expect(await raw`select id from quiz_results order by id`).toHaveLength(2)
  })

  it('saves a quiz whose text held a NUL character, without it', async () => {
    const { user, cookie } = await signedIn()
    const book = await importBook(user.id)
    const body = save(1, at(1), 2)
    body.questions[0] = { ...asked(1), question: 'Who\u0000?' }
    await saved(cookie, book, body)
    const [row] = await raw<{ questions: { question: string }[] }[]>`select questions from quiz_results`
    expect(row?.questions[0]?.question).toBe('Who?')
  })

  it('refuses a save at a page the book doesn’t have', async () => {
    const { user, cookie } = await signedIn()
    const book = await importBook(user.id)
    expect(await answer(await post(cookie, book, save(1, at(2, 3), 3)))).toEqual([400, { error: 'invalid' }])
    expect(await answer(await post(cookie, book, save(1, { printedPage: 3 }, 3)))).toEqual([400, { error: 'invalid' }])
    expect(await answer(await post(cookie, book, { action: 'list', position: { chapter: 'four', page: 1 } }))).toEqual([
      400,
      { error: 'invalid' },
    ])
    expect(await raw`select 1 from quiz_results`).toHaveLength(0)
  })

  it('refuses an id that is another reader’s', async () => {
    const { cookie } = await signedIn()
    const other = await signedIn()
    const place = { chapter: 'chapter-1', page: 1 }
    await saved(other.cookie, 'pride-and-prejudice', save(1, place, 2))
    expect(await answer(await post(cookie, 'pride-and-prejudice', save(1, place, 5)))).toEqual([
      400,
      { error: 'invalid' },
    ])
  })

  it('deletes the reader’s results in the book, and no one else’s', async () => {
    const { user, cookie } = await signedIn()
    const other = await signedIn()
    const book = await importBook(user.id)
    const place = { chapter: 'chapter-1', page: 1 }
    await saved(cookie, book, save(1, at(1), 2))
    await saved(cookie, book, save(2, at(2), 2))
    await saved(cookie, 'pride-and-prejudice', save(3, place, 2))
    await saved(other.cookie, 'pride-and-prejudice', save(4, place, 2))
    expect(await answer(await post(cookie, book, { action: 'delete' }))).toEqual([200, { deleted: 2 }])
    expect(await answer(await post(cookie, book, { action: 'list', position: at(1) }))).toEqual([
      200,
      { state: 'ready', chapters: [] },
    ])
    expect((await raw<{ id: string }[]>`select id from quiz_results order by id`).map((r) => r.id)).toEqual([
      idOf(3),
      idOf(4),
    ])
  })

  it('answers signed_out without a session', async () => {
    expect(await answer(await post(null, 'pride-and-prejudice', { action: 'delete' }))).toEqual([
      401,
      { error: 'signed_out' },
    ])
  })

  it('answers not_found for someone else’s private book, and saves nothing to it', async () => {
    const { cookie } = await signedIn()
    const owner = await signedIn()
    const book = await importBook(owner.user.id)
    expect(await answer(await post(cookie, book, save(1, at(1), 2)))).toEqual([404, { error: 'not_found' }])
    expect(await answer(await post(cookie, book, { action: 'list', position: at(1) }))).toEqual([
      404,
      { error: 'not_found' },
    ])
    expect(await answer(await post(cookie, book, { action: 'delete' }))).toEqual([404, { error: 'not_found' }])
    expect(await raw`select 1 from quiz_results`).toHaveLength(0)
  })

  it('answers invalid for a body it can’t read', async () => {
    const { cookie } = await signedIn()
    expect(await answer(await post(cookie, 'pride-and-prejudice', '{'))).toEqual([400, { error: 'invalid' }])
    expect(await answer(await post(cookie, 'pride-and-prejudice', { action: 'save' }))).toEqual([
      400,
      { error: 'invalid' },
    ])
    expect(await answer(await post(cookie, 'pride-and-prejudice', { action: 'list', position: 'one' }))).toEqual([
      400,
      { error: 'invalid' },
    ])
  })
})
