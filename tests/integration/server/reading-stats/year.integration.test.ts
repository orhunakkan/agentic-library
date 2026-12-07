import { afterAll, describe, expect } from 'vitest'
import { refFor } from '~/server/books/ref'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { statsState } from '~/server/reading-stats/read'
import { activeYears, saveTime, yearHighlights } from '~/server/reading-stats/store'
import { yearReviewState } from '~/server/reading-stats/year'
import { finishBook, readAgain, unfinish } from '~/server/reading-status/store'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { deleteBook, finishImport, startImport, storeChapter } from '~/server/user-books'
import { privateBookSlug } from '~/shared/content/book-slug'
import { NO_DETAILS } from '~/shared/import/details.ts'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { dayIn } from '~/shared/reading-stats/days'
import type { YearReviewState } from '~/shared/reading-stats/year-review'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

let users = 0
const newUser = () => testUser(db(), `year-${++users}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'
const PRIDE = 'pride-and-prejudice'
const THIS_YEAR = Number(dayIn(new Date(), 'UTC').slice(0, 4))
const LAST_YEAR = THIS_YEAR - 1

async function signedIn(zone: string | null = null) {
  const user = await newUser()
  if (zone) await raw`update users set time_zone = ${zone} where id = ${user.id}`
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, cookie: `${cookieName}=${token}` }
}

async function privateBook(userId: number, title: string): Promise<string> {
  const start = await startImport(
    db(),
    userId,
    { title, author: 'Ada', language: 'en', details: NO_DETAILS, chapterCount: 1 },
    new Date(),
    DEFAULT_LIMITS,
  )
  if (!start.ok) throw new Error('could not start')
  await storeChapter(db(), userId, start.id, 0, { title: 'Opening', pages: ['<p>one</p>'] }, DEFAULT_LIMITS)
  expect(await finishImport(db(), userId, start.id, null)).toBe('ok')
  return start.id
}

const get = (cookie: string | null) =>
  new Request(`${origin}/account/stats/year/${THIS_YEAR}`, { headers: cookie ? { cookie } : {} })

async function ready(cookie: string, year: number) {
  const found: YearReviewState = await yearReviewState(get(cookie), year)
  if (found.state !== 'ready') throw new Error(found.state)
  return found
}

let sessions = 0
const session = (day: string, seconds: number, kind: 'reading' | 'listening' = 'reading') => ({
  id: `00000000-0000-4000-9000-${String(++sessions).padStart(12, '0')}`,
  kind,
  day,
  seconds,
  book: null,
  startedAt: null,
  words: 0,
  wordSeconds: 0,
})

const addRead = (userId: number, slug: string, at: string) =>
  raw`insert into book_reads (user_id, book_slug, finished_at) values (${userId}, ${slug}, ${at}::timestamptz)`
const addPrivateRead = (userId: number, bookId: string, at: string) =>
  raw`insert into book_reads (user_id, user_book_id, finished_at) values (${userId}, ${bookId}, ${at}::timestamptz)`

const highlight = (userId: number, at: string, book: { slug?: string; bookId?: string } = { slug: PRIDE }) => raw`
  insert into highlights (user_id, book_slug, user_book_id, chapter, page, start_offset, end_offset, exact, color,
    created_at)
  values (${userId}, ${book.slug ?? null}, ${book.bookId ?? null}, 'one', 1, 0, 4, 'text', 'yellow',
    ${at}::timestamptz)`

describe('yearReviewState', () => {
  it('says signed out without a session', async () => {
    expect(await yearReviewState(get(null), THIS_YEAR)).toEqual({ state: 'signed_out' })
  })

  it('is ready and empty for a new reader this year, with only this year to choose', async () => {
    const { cookie } = await signedIn()
    const found = await ready(cookie, THIS_YEAR)
    expect(found.years).toEqual([THIS_YEAR])
    expect(found.review).toMatchObject({
      year: THIS_YEAR,
      complete: false,
      readingSeconds: 0,
      daysRead: 0,
      finished: [],
      highlights: 0,
      mostHighlighted: null,
    })
  })

  it('is not found for a year after this one, or before the reader’s first', async () => {
    const { cookie, user } = await signedIn()
    await addRead(user.id, PRIDE, `${LAST_YEAR - 1}-06-01T12:00:00Z`)
    expect(await yearReviewState(get(cookie), THIS_YEAR + 1)).toEqual({ state: 'not_found' })
    expect(await yearReviewState(get(cookie), LAST_YEAR - 2)).toEqual({ state: 'not_found' })
    const gap = await ready(cookie, LAST_YEAR)
    expect(gap.years).toEqual([THIS_YEAR, LAST_YEAR - 1])
    expect(gap.review.complete).toBe(true)
  })

  it('works out one reader’s year: time, days, highlights and finished books with labels', async () => {
    const { cookie, user } = await signedIn()
    const notes = await privateBook(user.id, 'Field notes')
    await saveTime(
      db(),
      user.id,
      [
        session(`${LAST_YEAR}-03-01`, 600),
        session(`${LAST_YEAR}-03-02`, 300, 'listening'),
        session(`${LAST_YEAR}-03-03`, 30),
        session(`${THIS_YEAR}-01-05`, 900),
      ],
      null,
    )
    await addRead(user.id, PRIDE, `${LAST_YEAR}-02-01T12:00:00Z`)
    await addPrivateRead(user.id, notes, `${LAST_YEAR}-05-01T12:00:00Z`)
    await highlight(user.id, `${LAST_YEAR}-03-01T12:00:00Z`)
    await highlight(user.id, `${LAST_YEAR}-03-02T12:00:00Z`)
    await highlight(user.id, `${LAST_YEAR}-03-02T12:00:00Z`, { bookId: notes })
    const found = await ready(cookie, LAST_YEAR)
    expect(found.years).toEqual([THIS_YEAR, LAST_YEAR])
    expect(found.review).toMatchObject({
      year: LAST_YEAR,
      complete: true,
      readingSeconds: 630,
      listeningSeconds: 300,
      daysRead: 2,
      longestRun: 2,
      busiestMonth: { month: 3, seconds: 930 },
      highlights: 3,
      mostHighlighted: { book: PRIDE, title: 'Pride and Prejudice', count: 2 },
    })
    expect(found.review.finished).toEqual([
      {
        book: PRIDE,
        title: 'Pride and Prejudice',
        author: 'Jane Austen',
        href: expect.stringMatching(new RegExp(`/${PRIDE}$`)),
        finishedAt: `${LAST_YEAR}-02-01T12:00:00.000Z`,
        reread: false,
      },
      {
        book: privateBookSlug(notes),
        title: 'Field notes',
        author: 'Ada',
        href: expect.stringContaining(notes),
        finishedAt: `${LAST_YEAR}-05-01T12:00:00.000Z`,
        reread: false,
      },
    ])
  })

  it('puts highlights and reads in the year of the reader’s zone', async () => {
    const { cookie, user } = await signedIn('Asia/Tokyo')
    const lateTokyo = `${LAST_YEAR - 1}-12-31T15:30:00Z`
    const earlyTokyo = `${LAST_YEAR - 1}-12-31T14:30:00Z`
    await highlight(user.id, lateTokyo)
    await highlight(user.id, earlyTokyo)
    await addRead(user.id, PRIDE, lateTokyo)
    const found = await ready(cookie, LAST_YEAR)
    expect(found.review.highlights).toBe(1)
    expect(found.review.finished.map((b) => b.finishedAt)).toEqual([new Date(lateTokyo).toISOString()])
    expect(found.years).toEqual([THIS_YEAR, LAST_YEAR, LAST_YEAR - 1])
    expect((await ready(cookie, LAST_YEAR - 1)).review.highlights).toBe(1)
  })

  it('counts a re-read again and marks it, and leaves out a read undone by Not finished', async () => {
    const { cookie, user } = await signedIn()
    const ref = refFor(PRIDE)
    expect(await finishBook(db(), user.id, ref)).toBe('added')
    expect(await readAgain(db(), user.id, ref)).toBe('ok')
    expect(await finishBook(db(), user.id, ref)).toBe('added')
    expect(await readAgain(db(), user.id, ref)).toBe('ok')
    expect(await finishBook(db(), user.id, ref)).toBe('added')
    expect(await unfinish(db(), user.id, ref)).toBe('ok')
    const found = await ready(cookie, THIS_YEAR)
    expect(found.review.finished.map((b) => [b.book, b.reread])).toEqual([
      [PRIDE, false],
      [PRIDE, true],
    ])
  })

  it('lists no year after the current one, though a session may be dated a day ahead', async () => {
    const { cookie, user } = await signedIn()
    await raw`
      insert into reading_time (user_id, id, kind, day, seconds)
      values (${user.id}, gen_random_uuid(), 'reading', ${`${THIS_YEAR + 1}-01-01`}::date, 600)`
    expect((await ready(cookie, THIS_YEAR)).years).toEqual([THIS_YEAR])
    expect(await yearReviewState(get(cookie), THIS_YEAR + 1)).toEqual({ state: 'not_found' })
  })

  it('never counts another reader’s rows', async () => {
    const { cookie } = await signedIn()
    const other = await newUser()
    await saveTime(db(), other.id, [session(`${THIS_YEAR}-01-02`, 900)], null)
    await addRead(other.id, PRIDE, `${LAST_YEAR}-06-01T12:00:00Z`)
    await highlight(other.id, `${THIS_YEAR}-01-02T12:00:00Z`)
    const found = await ready(cookie, THIS_YEAR)
    expect(found.years).toEqual([THIS_YEAR])
    expect(found.review).toMatchObject({ readingSeconds: 0, finished: [], highlights: 0 })
    expect(await yearReviewState(get(cookie), LAST_YEAR)).toEqual({ state: 'not_found' })
  })

  it('drops a deleted private book from the finished books', async () => {
    const { cookie, user } = await signedIn()
    const notes = await privateBook(user.id, 'Field notes')
    await addPrivateRead(user.id, notes, `${THIS_YEAR}-01-02T12:00:00Z`)
    await addRead(user.id, PRIDE, `${THIS_YEAR}-01-03T12:00:00Z`)
    expect(await deleteBook(db(), user.id, notes)).toBe(true)
    const found = await ready(cookie, THIS_YEAR)
    expect(found.review.finished.map((b) => b.book)).toEqual([PRIDE])
  })
})

describe('statsState', () => {
  it('lists the years the reader can review, as the year’s page does', async () => {
    const { cookie, user } = await signedIn()
    await addRead(user.id, PRIDE, `${LAST_YEAR - 2}-06-01T12:00:00Z`)
    const stats = await statsState(get(cookie))
    if (stats.state !== 'ready') throw new Error(stats.state)
    expect(stats.years).toEqual([THIS_YEAR, LAST_YEAR - 2])
    expect(stats.years).toEqual((await ready(cookie, THIS_YEAR)).years)
  })
})

describe('the store', () => {
  it('groups a year’s highlights per book, between two instants', async () => {
    const user = await newUser()
    const notes = await privateBook(user.id, 'Field notes')
    await highlight(user.id, '2025-12-31T23:59:59Z')
    await highlight(user.id, '2026-01-01T00:00:00Z')
    await highlight(user.id, '2026-06-01T00:00:00Z')
    await highlight(user.id, '2026-06-01T00:00:00Z', { bookId: notes })
    await highlight(user.id, '2027-01-01T00:00:00Z')
    const rows = await yearHighlights(db(), user.id, new Date('2026-01-01T00:00:00Z'), new Date('2027-01-01T00:00:00Z'))
    expect(rows.sort((a, b) => b.count - a.count)).toEqual([
      { ref: refFor(PRIDE), count: 2 },
      { ref: refFor(privateBookSlug(notes)), count: 1 },
    ])
  })

  it('lists the years with time, reads or highlights, newest first, in the zone', async () => {
    const user = await newUser()
    await saveTime(db(), user.id, [session('2021-04-01', 10)], null)
    await addRead(user.id, PRIDE, '2023-12-31T20:00:00Z')
    await highlight(user.id, '2019-05-01T12:00:00Z')
    expect(await activeYears(db(), user.id, 'UTC')).toEqual([2023, 2021, 2019])
    expect(await activeYears(db(), user.id, 'Asia/Tokyo')).toEqual([2024, 2021, 2019])
  })
})
