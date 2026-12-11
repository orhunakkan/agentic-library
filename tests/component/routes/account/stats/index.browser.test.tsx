import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page } from 'vitest/browser'

vi.mock('~/client/features/reading-stats/reading-time', () => ({ flushReadingTime: () => Promise.resolve(false) }))

import { Route } from '~/routes/account/stats/index'
import type { ReadingStatsState } from '~/shared/reading-stats/contract'
import { addDays } from '~/shared/reading-stats/days'
import { pageTitle, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { pageText, shownText } from '../../../../support/client/page-text'
import { mountRoute } from '../../../../support/client/router'

type Ready = Extract<ReadingStatsState, { state: 'ready' }>

const server = vi.hoisted(() => ({ getReadingStats: vi.fn<() => Promise<ReadingStatsState>>() }))
vi.mock('~/server/account-functions', () => server)

const none = { reading: 0, listening: 0 }

/** A reader with nothing read yet and no goals. */
const EMPTY: Ready = {
  state: 'ready',
  today: '2026-12-04',
  zone: 'UTC',
  goalMinutes: 15,
  todaySeconds: 0,
  current: 0,
  best: 0,
  todayMet: false,
  toKeepSeconds: 900,
  week: [],
  totals: { week: none, month: none, year: none, all: none },
  finished: [],
  finishedThisYear: 0,
  hasAny: false,
  years: [2026],
  yearGoal: { year: 2026, books: null, hours: null },
  calendar: [],
  books: [],
  sessions: [],
  unsplitBefore: null,
  speed: null,
}

/** The last week, ending on Friday 4 December 2026, with time on some days. */
const WEEK = [0, 0, 300, 1200, 0, 2400, 61].map((seconds, i) => ({
  day: addDays('2026-11-28', i),
  readingSeconds: seconds,
  listeningSeconds: 0,
  goalMinutes: 20,
  met: seconds >= 1200,
}))

/** The last year's calendar up to 4 December 2026, from a Sunday, with time on a few days. */
const CALENDAR = Array.from({ length: 52 * 7 + 6 }, (_, i) => {
  const day = addDays('2025-11-30', i)
  const seconds = day.endsWith('-01') ? 1500 : day.endsWith('-15') ? 3000 : 0
  return { day, seconds, goalMinutes: 20, met: seconds >= 1200 }
})

/** A reader with time, goals, finished books and sessions, their titles accented so no data reads as English. */
const FULL: Ready = {
  ...EMPTY,
  goalMinutes: 20,
  todaySeconds: 61,
  current: 12,
  best: 40,
  toKeepSeconds: 1139,
  week: WEEK,
  totals: {
    week: { reading: 3961, listening: 0 },
    month: { reading: 7200, listening: 1800 },
    year: { reading: 360_000, listening: 7260 },
    all: { reading: 3_600_000, listening: 7260 },
  },
  finished: [
    { book: 'emma', title: 'Éḿḿá', href: '/library/s/emma', finishedAt: '2020-03-15T12:00:00.000Z', reads: 1 },
    { book: 'persuasion', title: 'Ƥéŕśúáśíóñ', href: '/library/s/p', finishedAt: '2020-02-15T12:00:00.000Z', reads: 3 },
  ],
  finishedThisYear: 1,
  hasAny: true,
  years: [2026, 2025, 2024],
  yearGoal: {
    year: 2026,
    books: { done: 7, goal: 24, met: false, ahead: -2 },
    hours: { done: 100, goal: 100, met: true, ahead: 0 },
  },
  calendar: CALENDAR,
  books: [
    {
      book: 'emma',
      title: 'Éḿḿá',
      href: '/library/s/emma',
      readingSeconds: 3600,
      listeningSeconds: 1800,
      sessions: 4,
      lastDay: '2026-12-02',
    },
    {
      book: 'gone',
      title: 'Ĝóñé',
      href: null,
      readingSeconds: 1350,
      listeningSeconds: 0,
      sessions: 1,
      lastDay: '2026-11-20',
    },
  ],
  sessions: [
    {
      id: '00000000-0000-4000-8000-000000000001',
      book: 'emma',
      title: 'Éḿḿá',
      href: '/library/s/emma',
      kind: 'reading',
      startedAt: '2026-12-02T18:30:00.000Z',
      seconds: 1800,
      wordsPerMinute: 250,
    },
    {
      id: '00000000-0000-4000-8000-000000000002',
      book: null,
      title: null,
      href: null,
      kind: 'listening',
      startedAt: '2026-12-01T07:05:00.000Z',
      seconds: 3720,
      wordsPerMinute: null,
    },
  ],
  unsplitBefore: '2026-03-04',
  speed: { wordsPerMinute: 1250, days: 90 },
}

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No answer was set up'))
})

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const open = () =>
  mountRoute(
    Route,
    '/account/stats/',
    { sourceUrl: null },
    { url: '/account/stats', context: { viewer: { username: 'ádá' } } },
  )

const TEXT_STATES: [state: string, answer: ReadingStatsState][] = [
  ['unavailable', { state: 'unavailable' }],
  ['nothing read yet', EMPTY],
  ['time, goals and finished books', FULL],
  [
    'a goal met today, one day’s streak, ahead of a yearly goal',
    {
      ...FULL,
      todaySeconds: 1260,
      todayMet: true,
      current: 1,
      best: 1,
      finishedThisYear: 2,
      speed: { wordsPerMinute: 1, days: 90 },
      yearGoal: {
        year: 2026,
        books: { done: 30, goal: 24, met: true, ahead: 6 },
        hours: { done: 3, goal: 1, met: false, ahead: 1 },
      },
      unsplitBefore: null,
    },
  ],
  [
    'behind by one, with a minute to keep the streak',
    {
      ...FULL,
      toKeepSeconds: 30,
      yearGoal: {
        year: 2026,
        books: { done: 1, goal: 1000, met: false, ahead: -1 },
        hours: { done: 1, goal: 3, met: false, ahead: -1 },
      },
      books: [],
      sessions: [],
    },
  ],
]

/** What saving the goals says, by the server's answer. */
const SAVES: [state: string, form: 'goal' | 'year', response: Response][] = [
  ['daily goal saved', 'goal', json(200, { goal: { minutes: 90, fromDay: '2026-12-04' } })],
  ['daily goal invalid', 'goal', json(400, { error: 'invalid' })],
  ['daily goal signed out', 'goal', json(401, { error: 'signed_out' })],
  ['daily goal failed', 'goal', json(500, { error: 'failed' })],
  ['yearly goals saved', 'year', json(200, { goal: { year: 2026, books: 24, hours: 100 } })],
  ['one yearly goal saved', 'year', json(200, { goal: { year: 2026, books: 1, hours: null } })],
  ['no yearly goal saved', 'year', json(200, { goal: { year: 2026, books: null, hours: null } })],
  ['yearly goals invalid', 'year', json(400, { error: 'invalid' })],
  ['yearly goals signed out', 'year', json(401, { error: 'signed_out' })],
  ['yearly goals failed', 'year', json(500, { error: 'failed' })],
]

/** What marking a book not finished says, by the server's answer. */
const UNFINISHES: [state: string, response: Response][] = [
  ['unfinished', json(200, { book: 'emma', finished: false, added: false })],
  ['not found', json(404, { error: 'not_found' })],
  ['signed out', json(401, { error: 'signed_out' })],
  ['invalid', json(400, { error: 'invalid' })],
  ['failed', json(500, { error: 'failed' })],
]

const noticeText = () =>
  [...document.querySelectorAll<HTMLElement>('[role="status"], [role="alert"]')].flatMap((notice) => shownText(notice))

describe('the reading stats page’s text', () => {
  it.each(TEXT_STATES)('reads in English as it did before translation: %s', async (_state, answer) => {
    server.getReadingStats.mockResolvedValue(answer)
    const router = await open()
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(SAVES)('says what saving did in English as before: %s', async (_state, form, response) => {
    fetchSpy.mockResolvedValue(response.clone())
    server.getReadingStats.mockResolvedValue(FULL)
    await open()
    await page.getByTestId(form === 'goal' ? 'stats-goal-save' : 'stats-year-goal-save').click()
    await expect.poll(noticeText).not.toEqual([])
    expect(noticeText()).toMatchSnapshot()
  })

  it.each(UNFINISHES)(
    'says what marking a book not finished did in English as before: %s',
    async (_state, response) => {
      fetchSpy.mockResolvedValue(response.clone())
      server.getReadingStats.mockResolvedValue(FULL)
      await open()
      await page.getByTestId('stats-unfinish').first().click()
      await expect.poll(noticeText).not.toEqual([])
      expect(noticeText()).toMatchSnapshot()
    },
  )
})

describe('the reading stats page in the pseudo-locale', () => {
  const openPseudo = () =>
    mountRoute(
      Route,
      '/account/stats/',
      { sourceUrl: null },
      { url: '/account/stats', context: { viewer: { username: 'ádá' }, locale: 'en-XA' } },
    )

  it.each(TEXT_STATES)('leaves no English: %s', async (_state, answer) => {
    server.getReadingStats.mockResolvedValue(answer)
    const router = await openPseudo()
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio'])).toEqual([])
  })

  it.each(SAVES)('leaves no English in what saving did: %s', async (_state, form, response) => {
    fetchSpy.mockResolvedValue(response.clone())
    server.getReadingStats.mockResolvedValue(FULL)
    await openPseudo()
    await page.getByTestId(form === 'goal' ? 'stats-goal-save' : 'stats-year-goal-save').click()
    await expect.poll(noticeText).not.toEqual([])
    expect(untranslatedWords(noticeText())).toEqual([])
  })

  it.each(UNFINISHES)('leaves no English in what marking a book not finished did: %s', async (_state, response) => {
    fetchSpy.mockResolvedValue(response.clone())
    server.getReadingStats.mockResolvedValue(FULL)
    await openPseudo()
    await page.getByTestId('stats-unfinish').first().click()
    await expect.poll(noticeText).not.toEqual([])
    expect(untranslatedWords(noticeText())).toEqual([])
  })
})
