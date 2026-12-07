import { afterAll, describe, expect, vi } from 'vitest'
import { refFor } from '~/server/books/ref'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { privateBookSlug } from '~/shared/content/book-slug'
import { NO_DETAILS } from '~/shared/import/details.ts'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})

import { handleFinished, handleGoal, handleYearGoal } from '~/server/reading-stats/actions'
import { statsState, summaryState } from '~/server/reading-stats/read'
import { saveTime, yearGoalOf } from '~/server/reading-stats/store'
import { readAgain } from '~/server/reading-status/store'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { deleteBook, finishImport, startImport, storeChapter } from '~/server/user-books'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import type { ReadingStatsState } from '~/shared/reading-stats/contract'
import { addDays, dayIn, dayStartIn } from '~/shared/reading-stats/days'
import { brokenPool } from '../../../support/server/broken-db'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

let users = 0
const newUser = () => testUser(db(), `reader-${++users}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'
const PRIDE = 'pride-and-prejudice'

async function signedIn() {
  const user = await newUser()
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, cookie: `${cookieName}=${token}` }
}

async function privateBook(userId: number, title = 'Notes'): Promise<string> {
  const start = await startImport(
    db(),
    userId,
    {
      title,
      author: 'Ada',
      language: 'en',
      details: NO_DETAILS,
      chapterCount: 1,
    },
    new Date(),
    DEFAULT_LIMITS,
  )
  if (!start.ok) throw new Error('could not start')
  await storeChapter(db(), userId, start.id, 0, { title: 'Opening', pages: ['<p>one</p>'] }, DEFAULT_LIMITS)
  expect(await finishImport(db(), userId, start.id, null)).toBe('ok')
  return start.id
}

const get = (cookie: string | null) => new Request(`${origin}/account/stats`, { headers: cookie ? { cookie } : {} })
const ready = async (cookie: string) => {
  const found = await statsState(get(cookie))
  if (found.state !== 'ready') throw new Error(found.state)
  return found as Extract<ReadingStatsState, { state: 'ready' }>
}

const post = (path: string, cookie: string | null, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
const goal = (cookie: string | null, body: unknown, headers?: Record<string, string>) =>
  handleGoal(post('/account/stats/goal', cookie, body, headers))
const yearGoal = (cookie: string | null, body: unknown, headers?: Record<string, string>) =>
  handleYearGoal(post('/account/stats/year-goal', cookie, body, headers))
const finished = (cookie: string | null, body: unknown, headers?: Record<string, string>) =>
  handleFinished(post('/account/stats/finished', cookie, body, headers))
const answer = async (response: Response) => [
  response.status,
  response.status === 403 ? null : ((await response.json()) as object),
]

let sessions = 0
const session = (day: string, seconds: number, kind: 'reading' | 'listening' = 'reading') => ({
  id: `00000000-0000-4000-8000-${String(++sessions).padStart(12, '0')}`,
  kind,
  day,
  seconds,
  book: null,
  startedAt: null,
  words: 0,
  wordSeconds: 0,
})
const addTime = (userId: number, items: ReturnType<typeof session>[], zone: string | null = null) =>
  saveTime(db(), userId, items, zone)
const setGoalRow = (userId: number, fromDay: string, minutes: number) =>
  raw`insert into reading_goals (user_id, from_day, minutes) values (${userId}, ${fromDay}::date, ${minutes})`

describe('the store', () => {
  it('refuses a session outside the column’s checks', async () => {
    const user = await newUser()
    await expect(addTime(user.id, [session('2026-11-21', 14_401)])).rejects.toThrow(/reading_time_seconds_check/)
    await expect(
      raw`insert into reading_time (user_id, id, kind, day, seconds)
          values (${user.id}, gen_random_uuid(), 'watching', '2026-11-21', 1)`,
    ).rejects.toThrow(/reading_time_kind_check/)
    await expect(setGoalRow(user.id, '2026-11-21', 0)).rejects.toThrow(/reading_goals_minutes_check/)
  })
})

describe('statsState', () => {
  it('says signed out without a session, and is ready and empty for a new reader', async () => {
    expect(await statsState(get(null))).toEqual({ state: 'signed_out' })
    expect(await summaryState(get(null))).toEqual({ state: 'signed_out' })
    const { cookie } = await signedIn()
    const stats = await ready(cookie)
    const today = dayIn(new Date(), 'UTC')
    expect(stats).toMatchObject({
      today,
      goalMinutes: 15,
      todaySeconds: 0,
      current: 0,
      best: 0,
      todayMet: false,
      toKeepSeconds: 900,
      finished: [],
      finishedThisYear: 0,
      hasAny: false,
    })
    expect(stats.week.map((d) => d.day)).toEqual(Array.from({ length: 7 }, (_, i) => addDays(today, i - 6)))
    expect(stats.totals.all).toEqual({ reading: 0, listening: 0 })
  })

  it('adds up each day in the stored zone, at most 24 hours a day, with each day’s goal and the streaks', async () => {
    const { user, cookie } = await signedIn()
    const zone = 'Pacific/Kiritimati'
    const today = dayIn(new Date(), zone)
    await addTime(
      user.id,
      [
        session(today, 600),
        session(today, 300, 'listening'),
        session(addDays(today, -1), 1200),
        session(addDays(today, -2), 1200),
        session(addDays(today, -4), 1200),
        session(addDays(today, -5), 1200),
        session(addDays(today, -6), 1200),
      ],
      zone,
    )
    await addTime(
      user.id,
      Array.from({ length: 7 }, () => session(addDays(today, -10), 14_400)),
    )
    await setGoalRow(user.id, addDays(today, -2), 30)
    await setGoalRow(user.id, today, 15)
    const stats = await ready(cookie)
    expect(stats).toMatchObject({
      today,
      goalMinutes: 15,
      todaySeconds: 900,
      todayMet: true,
      current: 1,
      best: 3,
      toKeepSeconds: 0,
      hasAny: true,
    })
    expect(stats.week.map((d) => [d.readingSeconds, d.listeningSeconds, d.goalMinutes, d.met])).toEqual([
      [1200, 0, 15, true],
      [1200, 0, 15, true],
      [1200, 0, 15, true],
      [0, 0, 15, false],
      [1200, 0, 30, false],
      [1200, 0, 30, false],
      [600, 300, 15, true],
    ])
    expect(stats.totals.week).toEqual({ reading: 600 + 5 * 1200, listening: 300 })
    expect(stats.totals.all).toEqual({ reading: 600 + 5 * 1200 + 86_400, listening: 300 })
    expect(await summaryState(get(cookie))).toEqual({
      state: 'ready',
      todaySeconds: 900,
      goalMinutes: 15,
      current: 1,
      todayMet: true,
      yearBooks: null,
    })
  })

  it('counts the month and the year by the zone’s calendar', async () => {
    const { user, cookie } = await signedIn()
    const zone = 'Asia/Kolkata'
    const today = dayIn(new Date(), zone)
    const monthStart = `${today.slice(0, 8)}01`
    const yearStart = `${today.slice(0, 4)}-01-01`
    await addTime(
      user.id,
      [
        session(today, 60),
        session(monthStart, 120),
        session(addDays(monthStart, -1), 240),
        session(yearStart, 480),
        session(addDays(yearStart, -1), 960),
      ],
      zone,
    )
    const stats = await ready(cookie)
    const inMonth = (day: string) => day.slice(0, 7) === today.slice(0, 7)
    const inYear = (day: string) => day.slice(0, 4) === today.slice(0, 4)
    const days: [string, number][] = [
      [today, 60],
      [monthStart, 120],
      [addDays(monthStart, -1), 240],
      [yearStart, 480],
      [addDays(yearStart, -1), 960],
    ]
    const sum = (keep: (day: string) => boolean) => days.filter(([d]) => keep(d)).reduce((n, [, s]) => n + s, 0)
    expect(stats.totals.month.reading).toBe(sum(inMonth))
    expect(stats.totals.year.reading).toBe(sum(inYear))
    expect(stats.totals.all.reading).toBe(sum(() => true))
  })

  it('lists finished books newest first with their titles and pages, leaving out a book that left the library', async () => {
    const { user, cookie } = await signedIn()
    const id = await privateBook(user.id, 'My notes')
    await raw`
      insert into book_reads (user_id, book_slug, finished_at)
      values (${user.id}, ${PRIDE}, now() - interval '1 day'), (${user.id}, ${PRIDE}, now() - interval '400 days')`
    await raw`insert into book_status (user_id, book_slug, status) values (${user.id}, ${PRIDE}, 'finished')`
    await raw`insert into book_reads (user_id, user_book_id) values (${user.id}, ${id})`
    await raw`insert into book_status (user_id, user_book_id, status) values (${user.id}, ${id}, 'finished')`
    await raw`insert into book_reads (user_id, book_slug) values (${user.id}, 'a-book-no-longer-here')`
    const stats = await ready(cookie)
    expect(stats.finished.map((f) => [f.book, f.title, f.href, f.reads])).toEqual([
      [privateBookSlug(id), 'My notes', `/account/books/${id}`, 1],
      [PRIDE, 'Pride and Prejudice', expect.stringMatching(new RegExp(`^/library/[^/]+/${PRIDE}$`)), 2],
    ])
    expect(stats.hasAny).toBe(true)
    expect(stats.finishedThisYear).toBeGreaterThanOrEqual(1)
  })

  /** A session row as the sync stores it, on today unless a day is given. */
  const addSession = (userId: number, fields: Record<string, unknown>) =>
    raw`insert into reading_time ${raw({
      user_id: userId,
      id: crypto.randomUUID(),
      kind: 'reading',
      day: dayIn(new Date(), 'UTC'),
      seconds: 600,
      ...fields,
    })}`

  it('adds up this year’s time by book, reading and listening, and none of another reader’s', async () => {
    const { user, cookie } = await signedIn()
    const other = await signedIn()
    const id = await privateBook(user.id, 'My notes')
    const today = dayIn(new Date(), 'UTC')
    const lastYear = `${Number(today.slice(0, 4)) - 1}-06-01`
    const started = new Date()
    await addSession(user.id, { book_slug: PRIDE, seconds: 600, started_at: started })
    await addSession(user.id, { book_slug: PRIDE, seconds: 300, kind: 'listening', started_at: started })
    await addSession(user.id, { user_book_id: id, seconds: 1200, started_at: started })
    await addSession(user.id, { book_slug: PRIDE, seconds: 9000, day: lastYear, started_at: new Date(lastYear) })
    await addSession(other.user.id, { book_slug: PRIDE, seconds: 5000, started_at: started })
    const stats = await ready(cookie)
    expect(stats.books).toEqual([
      {
        book: privateBookSlug(id),
        title: 'My notes',
        href: `/account/books/${id}`,
        readingSeconds: 1200,
        listeningSeconds: 0,
        sessions: 1,
        lastDay: today,
      },
      {
        book: PRIDE,
        title: 'Pride and Prejudice',
        href: expect.stringMatching(new RegExp(`^/library/[^/]+/${PRIDE}$`)),
        readingSeconds: 600,
        listeningSeconds: 300,
        sessions: 2,
        lastDay: today,
      },
    ])
    expect(stats.unsplitBefore).toBeNull()
  })

  it('labels a catalogue book that left the library as the labels do, and lists the newest sessions', async () => {
    const { user, cookie } = await signedIn()
    const id = await privateBook(user.id, 'My notes')
    const now = Date.now()
    const [first, second, third] = [90, 30, 10].map((minutesAgo) => new Date(now - minutesAgo * 60_000))
    await addSession(user.id, { book_slug: 'a-book-no-longer-here', started_at: first })
    await addSession(user.id, { user_book_id: id, started_at: second, words: 2500, word_seconds: 600 })
    await addSession(user.id, { kind: 'listening', started_at: third })
    await addSession(user.id, { book_slug: PRIDE })
    const stats = await ready(cookie)
    expect(stats.books.map((b) => [b.book, b.title, b.href])).toEqual([
      ['a-book-no-longer-here', 'A book no longer in the library', null],
      [privateBookSlug(id), 'My notes', `/account/books/${id}`],
      [PRIDE, 'Pride and Prejudice', expect.any(String)],
    ])
    expect(stats.sessions.map((s) => [s.book, s.title, s.href, s.kind, s.startedAt, s.wordsPerMinute])).toEqual([
      [null, null, null, 'listening', third?.toISOString(), null],
      [privateBookSlug(id), 'My notes', `/account/books/${id}`, 'reading', second?.toISOString(), 250],
      ['a-book-no-longer-here', 'A book no longer in the library', null, 'reading', first?.toISOString(), null],
    ])
  })

  it('says from when time is split by book while this year holds time from before, in the reader’s zone', async () => {
    const { user, cookie } = await signedIn()
    await raw`update users set time_zone = 'Europe/Istanbul' where id = ${user.id}`
    const today = dayIn(new Date(), 'Europe/Istanbul')
    await addSession(user.id, { day: today })
    expect((await ready(cookie)).unsplitBefore).toBe(today)
    await addSession(user.id, { day: today, book_slug: PRIDE, started_at: '2026-12-03T22:30:00Z' })
    expect((await ready(cookie)).unsplitBefore).toBe('2026-12-04')
    await raw`delete from reading_time where user_id = ${user.id} and started_at is null`
    expect((await ready(cookie)).unsplitBefore).toBeNull()
  })

  it('gives the reading speed over the last 90 days of reading only, once there are 10 minutes of pages', async () => {
    const { user, cookie } = await signedIn()
    const today = dayIn(new Date(), 'UTC')
    await addSession(user.id, { book_slug: PRIDE, words: 1000, word_seconds: 300 })
    expect((await ready(cookie)).speed).toBeNull()
    await addSession(user.id, { book_slug: PRIDE, day: addDays(today, -89), words: 1450, word_seconds: 300 })
    await addSession(user.id, { book_slug: PRIDE, day: addDays(today, -90), words: 9000, word_seconds: 600 })
    await addSession(user.id, { kind: 'listening', words: 9000, word_seconds: 600 })
    expect((await ready(cookie)).speed).toEqual({ wordsPerMinute: 245, days: 90 })
  })

  it('says unavailable when the database fails, logged as reading stats read', async () => {
    const { cookie } = await signedIn()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const real = getDb()
    try {
      vi.mocked(getDb).mockReturnValueOnce(real).mockReturnValueOnce(brokenPool)
      expect(await statsState(get(cookie))).toEqual({ state: 'unavailable' })
      vi.mocked(getDb).mockReturnValueOnce(real).mockReturnValueOnce(brokenPool)
      expect(await summaryState(get(cookie))).toEqual({ state: 'unavailable' })
      expect(errors.mock.calls.map((call) => String(call[0]))).toEqual([
        expect.stringMatching(/^\[reading stats read\] /),
        expect.stringMatching(/^\[reading stats read\] /),
      ])
    } finally {
      errors.mockRestore()
    }
  })
})

describe('POST /account/stats/goal', () => {
  it('refuses a signed-out request, bad bodies and a goal outside the choices', async () => {
    const { cookie } = await signedIn()
    const body = { minutes: 30, zone: 'UTC' }
    expect(await answer(await goal(null, body))).toEqual([401, { error: 'signed_out' }])
    expect(await answer(await goal(cookie, '{'))).toEqual([400, { error: 'invalid' }])
    expect(await answer(await goal(cookie, { minutes: 25, zone: 'UTC' }))).toEqual([400, { error: 'invalid' }])
    expect(await answer(await goal(cookie, { minutes: 30, zone: 'Mars/Olympus' }))).toEqual([400, { error: 'invalid' }])
    expect(await raw`select 1 from reading_goals`).toHaveLength(0)
  })

  it('sets the goal from today in the zone sent, keeps the zone, and replaces today’s goal', async () => {
    const { user, cookie } = await signedIn()
    const zone = 'Pacific/Kiritimati'
    const today = dayIn(new Date(), zone)
    expect(await answer(await goal(cookie, { minutes: 30, zone }))).toEqual([
      200,
      { goal: { minutes: 30, fromDay: today } },
    ])
    await goal(cookie, { minutes: 5, zone })
    expect(await raw`select from_day::text as day, minutes from reading_goals where user_id = ${user.id}`).toEqual([
      { day: today, minutes: 5 },
    ])
    expect((await raw`select time_zone from users where id = ${user.id}`)[0]?.time_zone).toBe(zone)
    const stats = await ready(cookie)
    expect(stats).toMatchObject({ today, goalMinutes: 5 })
    expect(stats.week[5]?.goalMinutes).toBe(15)
  })

  it('answers 500 failed when the database fails, logged without the body', async () => {
    const { cookie } = await signedIn()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const real = getDb()
    try {
      vi.mocked(getDb).mockReturnValueOnce(real).mockReturnValueOnce(brokenPool)
      expect(await answer(await goal(cookie, { minutes: 90, zone: 'Europe/Istanbul' }))).toEqual([
        500,
        { error: 'failed' },
      ])
      const lines = errors.mock.calls.map((call) => String(call[0]))
      expect(lines).toEqual([expect.stringMatching(/^\[reading goal\] /)])
      expect(lines.join('\n')).not.toContain('Istanbul')
    } finally {
      errors.mockRestore()
    }
  })
})

describe('POST /account/stats/year-goal', () => {
  const yearGoalRows = (userId: number) =>
    raw`select year, books, hours from reading_year_goals where user_id = ${userId} order by year`

  /** Runs `body` with the clock at `iso`, faking only Date so Postgres and timers carry on. */
  async function at<T>(iso: string, body: () => Promise<T>): Promise<T> {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(iso))
    try {
      return await body()
    } finally {
      vi.useRealTimers()
    }
  }

  it('refuses a signed-out request, bad bodies and numbers out of range', async () => {
    const { cookie } = await signedIn()
    const body = { books: 24, hours: 200, zone: 'UTC' }
    expect(await answer(await yearGoal(null, body))).toEqual([401, { error: 'signed_out' }])
    expect(await answer(await yearGoal(cookie, '{'))).toEqual([400, { error: 'invalid' }])
    expect(await answer(await yearGoal(cookie, { books: 0, hours: 200, zone: 'UTC' }))).toEqual([
      400,
      { error: 'invalid' },
    ])
    expect(await answer(await yearGoal(cookie, { books: 24, hours: 5001, zone: 'UTC' }))).toEqual([
      400,
      { error: 'invalid' },
    ])
    expect(await answer(await yearGoal(cookie, { ...body, zone: 'Mars/Olympus' }))).toEqual([400, { error: 'invalid' }])
    expect(await raw`select 1 from reading_year_goals`).toHaveLength(0)
  })

  it('sets, changes and clears the current year’s goal, and keeps the zone', async () => {
    const { user, cookie } = await signedIn()
    const zone = 'Asia/Kolkata'
    const year = Number(dayIn(new Date(), zone).slice(0, 4))
    expect(await answer(await yearGoal(cookie, { books: 24, hours: 200, zone }))).toEqual([
      200,
      { goal: { year, books: 24, hours: 200 } },
    ])
    expect(await yearGoalOf(db(), user.id, year)).toEqual({ books: 24, hours: 200 })
    expect((await raw`select time_zone from users where id = ${user.id}`)[0]?.time_zone).toBe(zone)

    expect(await answer(await yearGoal(cookie, { books: null, hours: 150, zone }))).toEqual([
      200,
      { goal: { year, books: null, hours: 150 } },
    ])
    expect(await yearGoalRows(user.id)).toEqual([{ year, books: null, hours: 150 }])

    expect(await answer(await yearGoal(cookie, { books: null, hours: null, zone }))).toEqual([
      200,
      { goal: { year, books: null, hours: null } },
    ])
    expect(await yearGoalRows(user.id)).toEqual([])
    expect(await yearGoalOf(db(), user.id, year)).toBeNull()
  })

  it('takes the year from the zone sent, on 31 December and 1 January, and keeps the past year’s goal', async () => {
    const { user, cookie } = await signedIn()
    await at('2026-12-31T20:00:00Z', async () => {
      expect(await answer(await yearGoal(cookie, { books: 12, hours: null, zone: 'UTC' }))).toEqual([
        200,
        { goal: { year: 2026, books: 12, hours: null } },
      ])
      expect(await answer(await yearGoal(cookie, { books: 30, hours: null, zone: 'Pacific/Kiritimati' }))).toEqual([
        200,
        { goal: { year: 2027, books: 30, hours: null } },
      ])
    })
    await at('2027-01-01T05:00:00Z', async () => {
      expect(await answer(await yearGoal(cookie, { books: null, hours: 90, zone: 'America/Los_Angeles' }))).toEqual([
        200,
        { goal: { year: 2026, books: null, hours: 90 } },
      ])
      expect(await answer(await yearGoal(cookie, { books: 40, hours: null, zone: 'UTC' }))).toEqual([
        200,
        { goal: { year: 2027, books: 40, hours: null } },
      ])
    })
    expect(await yearGoalRows(user.id)).toEqual([
      { year: 2026, books: null, hours: 90 },
      { year: 2027, books: 40, hours: null },
    ])
    expect(await yearGoalOf(db(), user.id, 2028)).toBeNull()
  })

  it('leaves another reader’s goal untouched', async () => {
    const ada = await signedIn()
    const bob = await signedIn()
    const year = Number(dayIn(new Date(), 'UTC').slice(0, 4))
    await yearGoal(ada.cookie, { books: 24, hours: 200, zone: 'UTC' })
    await yearGoal(bob.cookie, { books: 5, hours: null, zone: 'UTC' })
    await yearGoal(bob.cookie, { books: null, hours: null, zone: 'UTC' })
    expect(await yearGoalRows(ada.user.id)).toEqual([{ year, books: 24, hours: 200 }])
    expect(await yearGoalRows(bob.user.id)).toEqual([])
  })

  it('refuses a row outside the table’s checks', async () => {
    const user = await newUser()
    await expect(
      raw`insert into reading_year_goals (user_id, year, books) values (${user.id}, 1999, 3)`,
    ).rejects.toThrow(/reading_year_goals_year_check/)
    await expect(
      raw`insert into reading_year_goals (user_id, year, books, hours) values (${user.id}, 2026, null, null)`,
    ).rejects.toThrow(/reading_year_goals_check/)
  })

  it('shows the goal’s progress on the Stats page, counting each finish, re-reads too, and Not finished', async () => {
    const { user, cookie } = await signedIn()
    const year = Number(dayIn(new Date(), 'UTC').slice(0, 4))
    expect((await ready(cookie)).yearGoal).toEqual({ year, books: null, hours: null })
    await yearGoal(cookie, { books: 2, hours: 1, zone: 'UTC' })
    await finished(cookie, { book: PRIDE, finished: true })
    expect((await ready(cookie)).yearGoal.books).toMatchObject({ done: 1, goal: 2, met: false })
    expect(await readAgain(db(), user.id, refFor(PRIDE))).toBe('ok')
    await finished(cookie, { book: PRIDE, finished: true })
    const stats = await ready(cookie)
    expect(stats.yearGoal.books).toMatchObject({ done: 2, goal: 2, met: true })
    expect(stats.finishedThisYear).toBe(1)
    await finished(cookie, { book: PRIDE, finished: false })
    expect((await ready(cookie)).yearGoal.books).toMatchObject({ done: 1, goal: 2, met: false })
    await addTime(user.id, [session(dayIn(new Date(), 'UTC'), 3_600, 'listening')])
    expect((await ready(cookie)).yearGoal.hours).toMatchObject({ done: 1, goal: 1, met: true })
  })

  it('counts this year’s reads for the library card from the zone’s new year, re-reads included', async () => {
    const { user, cookie } = await signedIn()
    const zone = 'Pacific/Kiritimati'
    const year = Number(dayIn(new Date(), zone).slice(0, 4))
    const start = dayStartIn(`${year}-01-01`, zone)
    const next = dayStartIn(`${year + 1}-01-01`, zone)
    await yearGoal(cookie, { books: 24, hours: null, zone })
    const readAt = (at: Date) =>
      raw`insert into book_reads (user_id, book_slug, finished_at) values (${user.id}, ${PRIDE}, ${at})`
    await readAt(new Date(start.getTime() - 1_000))
    await readAt(start)
    await readAt(new Date())
    await readAt(new Date())
    await readAt(next)
    const summary = await summaryState(get(cookie))
    expect(summary).toMatchObject({ state: 'ready', yearBooks: { done: 3, goal: 24 } })
    expect((await ready(cookie)).yearGoal.books?.done).toBe(3)
  })

  it('gives the library card no books pace without a books goal', async () => {
    const { cookie } = await signedIn()
    await finished(cookie, { book: PRIDE, finished: true })
    expect(await summaryState(get(cookie))).toMatchObject({ yearBooks: null })
    await yearGoal(cookie, { books: null, hours: 100, zone: 'UTC' })
    expect(await summaryState(get(cookie))).toMatchObject({ yearBooks: null })
  })

  it('starts the new year with no goal on 1 January, in the reader’s zone', async () => {
    const { user, cookie } = await signedIn()
    await at('2026-12-31T20:00:00Z', async () => {
      await yearGoal(cookie, { books: 24, hours: null, zone: 'America/Los_Angeles' })
      expect((await ready(cookie)).yearGoal).toMatchObject({ year: 2026, books: { goal: 24 } })
    })
    await at('2027-01-01T07:59:00Z', async () => {
      expect((await ready(cookie)).yearGoal).toMatchObject({ year: 2026, books: { goal: 24 } })
    })
    await at('2027-01-01T08:00:00Z', async () => {
      expect((await ready(cookie)).yearGoal).toEqual({ year: 2027, books: null, hours: null })
    })
    expect(await yearGoalRows(user.id)).toEqual([{ year: 2026, books: 24, hours: null }])
  })

  it('answers 500 failed when the database fails, logged without the body', async () => {
    const { cookie } = await signedIn()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const real = getDb()
    try {
      vi.mocked(getDb).mockReturnValueOnce(real).mockReturnValueOnce(brokenPool)
      expect(await answer(await yearGoal(cookie, { books: 24, hours: 200, zone: 'Europe/Istanbul' }))).toEqual([
        500,
        { error: 'failed' },
      ])
      const lines = errors.mock.calls.map((call) => String(call[0]))
      expect(lines).toEqual([expect.stringMatching(/^\[yearly goal\] /)])
      expect(lines.join('\n')).not.toContain('Istanbul')
    } finally {
      errors.mockRestore()
    }
  })
})

describe('POST /account/stats/finished', () => {
  it('refuses a signed-out request and bad bodies', async () => {
    const { cookie } = await signedIn()
    const body = { book: PRIDE, finished: true }
    expect(await answer(await finished(null, body))).toEqual([401, { error: 'signed_out' }])
    expect(await answer(await finished(cookie, '{'))).toEqual([400, { error: 'invalid' }])
    expect(await answer(await finished(cookie, { book: PRIDE }))).toEqual([400, { error: 'invalid' }])
    expect(await raw`select 1 from book_reads`).toHaveLength(0)
  })

  it('marks a book finished once, and takes the mark off', async () => {
    const { user, cookie } = await signedIn()
    expect(await answer(await finished(cookie, { book: PRIDE, finished: true }))).toEqual([
      200,
      { book: PRIDE, finished: true, added: true },
    ])
    expect(await answer(await finished(cookie, { book: PRIDE, finished: true }))).toEqual([
      200,
      { book: PRIDE, finished: true, added: false },
    ])
    expect((await ready(cookie)).finished.map((f) => f.book)).toEqual([PRIDE])
    expect(await answer(await finished(cookie, { book: PRIDE, finished: false }))).toEqual([
      200,
      { book: PRIDE, finished: false, added: false },
    ])
    expect(await raw`select 1 from book_reads where user_id = ${user.id}`).toHaveLength(0)
    expect((await finished(cookie, { book: PRIDE, finished: false })).status).toBe(200)
  })

  it('takes only the re-read off with Not finished, keeping the first read, and leaves the book reading', async () => {
    const { user, cookie } = await signedIn()
    await finished(cookie, { book: PRIDE, finished: true })
    expect(await readAgain(db(), user.id, refFor(PRIDE))).toBe('ok')
    expect(await answer(await finished(cookie, { book: PRIDE, finished: true }))).toEqual([
      200,
      { book: PRIDE, finished: true, added: true },
    ])
    expect((await ready(cookie)).finished).toEqual([expect.objectContaining({ book: PRIDE, reads: 2 })])
    expect((await finished(cookie, { book: PRIDE, finished: false })).status).toBe(200)
    expect((await ready(cookie)).finished).toEqual([expect.objectContaining({ book: PRIDE, reads: 1 })])
    expect(await raw`select status from book_status where user_id = ${user.id}`).toEqual([{ status: 'reading' }])
    expect((await finished(cookie, { book: PRIDE, finished: false })).status).toBe(200)
    expect((await ready(cookie)).finished).toEqual([])
    expect(await raw`select status from book_status where user_id = ${user.id}`).toEqual([{ status: 'reading' }])
  })

  it('takes a book whose status moved on off the list, keeping its status', async () => {
    const { user, cookie } = await signedIn()
    await raw`insert into book_reads (user_id, book_slug) values (${user.id}, ${PRIDE})`
    await raw`insert into book_status (user_id, book_slug, status) values (${user.id}, ${PRIDE}, 'to_read')`
    expect((await ready(cookie)).finished.map((f) => f.book)).toEqual([PRIDE])
    expect((await finished(cookie, { book: PRIDE, finished: false })).status).toBe(200)
    expect((await ready(cookie)).finished).toEqual([])
    expect(await raw`select status from book_status where user_id = ${user.id}`).toEqual([{ status: 'to_read' }])
  })

  it('is a 404 for an unknown book, one that left the library, and another reader’s private book', async () => {
    const ada = await signedIn()
    const bob = await signedIn()
    const id = await privateBook(ada.user.id)
    const notFound = [404, { error: 'not_found' }]
    expect(await answer(await finished(bob.cookie, { book: 'no-such-book', finished: true }))).toEqual(notFound)
    await raw`insert into book_status (user_id, book_slug, status) values (${bob.user.id}, 'a-book-no-longer-here', 'finished')`
    expect(await answer(await finished(bob.cookie, { book: 'a-book-no-longer-here', finished: false }))).toEqual(
      notFound,
    )
    expect(await answer(await finished(bob.cookie, { book: privateBookSlug(id), finished: true }))).toEqual(notFound)
    expect(await answer(await finished(bob.cookie, { book: privateBookSlug(id), finished: false }))).toEqual(notFound)
    expect(await answer(await finished(ada.cookie, { book: privateBookSlug(id), finished: true }))).toEqual([
      200,
      { book: privateBookSlug(id), finished: true, added: true },
    ])
  })

  it('deletes a private book’s mark with the book and keeps the time', async () => {
    const { user, cookie } = await signedIn()
    const id = await privateBook(user.id)
    await finished(cookie, { book: privateBookSlug(id), finished: true })
    await addTime(user.id, [session(dayIn(new Date(), 'UTC'), 600)])
    expect(await deleteBook(db(), user.id, id)).toBe(true)
    expect(await raw`select 1 from book_status union all select 1 from book_reads`).toHaveLength(0)
    expect(await raw`select seconds from reading_time where user_id = ${user.id}`).toEqual([{ seconds: 600 }])
  })

  it('answers 500 failed when the database fails, logged as finished book', async () => {
    const { cookie } = await signedIn()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const real = getDb()
    try {
      vi.mocked(getDb).mockReturnValueOnce(real).mockReturnValueOnce(brokenPool)
      expect(await answer(await finished(cookie, { book: PRIDE, finished: true }))).toEqual([500, { error: 'failed' }])
      const lines = errors.mock.calls.map((call) => String(call[0]))
      expect(lines).toEqual([expect.stringMatching(/^\[finished book\] /)])
      expect(lines.join('\n')).not.toContain(PRIDE)
    } finally {
      errors.mockRestore()
    }
  })
})

describe('the account', () => {
  it('takes all of it when it is deleted', async () => {
    const { user, cookie } = await signedIn()
    await addTime(user.id, [session('2026-11-21', 60)], 'UTC')
    await finished(cookie, { book: PRIDE, finished: true })
    await setGoalRow(user.id, '2026-11-21', 30)
    await yearGoal(cookie, { books: 24, hours: 200, zone: 'UTC' })
    await raw`delete from users where id = ${user.id}`
    expect(await raw`select 1 from reading_time`).toHaveLength(0)
    expect(await raw`select 1 from book_status union all select 1 from book_reads`).toHaveLength(0)
    expect(await raw`select 1 from reading_goals`).toHaveLength(0)
    expect(await raw`select 1 from reading_year_goals`).toHaveLength(0)
  })
})
