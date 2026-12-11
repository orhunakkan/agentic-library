import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import {
  bestText,
  bookTimeText,
  dayLabel,
  dayName,
  durationText,
  FINISHED_ERRORS,
  finishedCountText,
  finishedDateText,
  finishedReadsText,
  finishedToast,
  formatDuration,
  GOAL_ERRORS,
  goalChoiceText,
  goalSavedText,
  paceText,
  SESSION_KINDS,
  STATS_INTRO,
  sessionBookTitle,
  sessionSpeedText,
  speedText,
  streakText,
  todayText,
  totalsText,
  unfinishedText,
  unsplitText,
  yearGoalErrorText,
  yearGoalSavedText,
  yearGoalText,
} from '~/client/features/reading-stats/stats-copy'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const e = testI18n('en')
const sayAll = (messages: Record<string, MessageDescriptor>) =>
  Object.fromEntries(Object.entries(messages).map(([key, message]) => [key, e._(message)]))

describe('formatDuration', () => {
  it('says the same in English through the page’s i18n', () => {
    for (const seconds of [0, 60, 2_700, 3_600, 3_900, 41 * 3_600 + 180])
      expect(durationText(e, seconds)).toBe(formatDuration(seconds))
  })

  it('reads whole minutes, rounded down, and hours past 60', () => {
    expect(formatDuration(0)).toBe('0 min')
    expect(formatDuration(59)).toBe('0 min')
    expect(formatDuration(60)).toBe('1 min')
    expect(formatDuration(2_700)).toBe('45 min')
    expect(formatDuration(3_600)).toBe('1 h')
    expect(formatDuration(3_660)).toBe('1 h 1 min')
    expect(formatDuration(3_900)).toBe('1 h 5 min')
    expect(formatDuration(41 * 3_600 + 180)).toBe('41 h 3 min')
  })
})

describe('the today line', () => {
  it('counts against the goal until it is met', () => {
    expect(todayText(e, 0, 15, false)).toBe('0 of 15 minutes today')
    expect(todayText(e, 12 * 60 + 59, 15, false)).toBe('12 of 15 minutes today')
    expect(todayText(e, 15 * 60, 15, true)).toBe('15 minutes today · goal met')
    expect(todayText(e, 23 * 60, 15, true)).toBe('23 minutes today · goal met')
  })
})

describe('the streak lines', () => {
  it('invite a first streak, and say what keeps one going', () => {
    expect(streakText(e, 0, false, 900)).toBe('No streak yet. Meet your goal today to start one.')
    expect(streakText(e, 1, true, 0)).toBe('1-day streak')
    expect(streakText(e, 4, true, 0)).toBe('4-day streak')
    expect(streakText(e, 4, false, 180)).toBe('4-day streak. Read 3 more minutes today to keep it.')
    expect(streakText(e, 4, false, 30)).toBe('4-day streak. Read 1 more minute today to keep it.')
  })

  it('give the best from 1 day, and the card’s from 1', () => {
    expect(bestText(e, 0)).toBeNull()
    expect(bestText(e, 1)).toBe('Best: 1 day')
    expect(bestText(e, 12)).toBe('Best: 12 days')
  })
})

describe('the week', () => {
  it('labels each day, today as Today', () => {
    expect(dayLabel(e, '2026-11-17', '2026-11-21')).toBe('Tue')
    expect(dayLabel(e, '2026-11-21', '2026-11-21')).toBe('Today')
  })

  it('names each day with its minutes and whether it met the goal', () => {
    expect(dayName(e, '2026-11-16', 23 * 60, true)).toBe('Monday 16 November: 23 minutes, goal met')
    expect(dayName(e, '2026-11-16', 60, false)).toBe('Monday 16 November: 1 minute, goal not met')
    expect(dayName(e, '2026-11-01', 0, false)).toBe('Sunday 1 November: no reading')
  })
})

describe('the totals', () => {
  it('leave listening out when there is none', () => {
    expect(totalsText(e, { reading: 30 * 3_600, listening: 11 * 3_600 })).toBe('Reading 30 h · Listening 11 h')
    expect(totalsText(e, { reading: 600, listening: 0 })).toBe('Reading 10 min')
    expect(totalsText(e, { reading: 0, listening: 0 })).toBe('Reading 0 min')
  })
})

describe('finished books', () => {
  it('count the year’s', () => {
    expect(finishedCountText(e, 0)).toBe('No books finished this year yet.')
    expect(finishedCountText(e, 1)).toBe('1 book finished this year')
    expect(finishedCountText(e, 3)).toBe('3 books finished this year')
  })

  it('say when, with the year only for another year', () => {
    const now = new Date(2026, 10, 21, 12)
    expect(finishedDateText(e, new Date(2026, 10, 3, 9).toISOString(), now)).toBe('Finished 3 November')
    expect(finishedDateText(e, new Date(2025, 5, 30, 9).toISOString(), now)).toBe('Finished 30 June 2025')
  })

  it('say how many times a book was read, only once it was read more than once', () => {
    expect(finishedReadsText(e, 0)).toBeNull()
    expect(finishedReadsText(e, 1)).toBeNull()
    expect(finishedReadsText(e, 2)).toBe('Read 2 times')
    expect(finishedReadsText(e, 12)).toBe('Read 12 times')
  })

  it('toast a newly finished book, and confirm taking the mark off', () => {
    expect(finishedToast('Pride and Prejudice')).toBe('Finished Pride and Prejudice. It’s in your reading stats.')
    expect(unfinishedText(e, 'Pride and Prejudice')).toBe('Pride and Prejudice is no longer marked finished.')
  })
})

describe('the goal', () => {
  it('labels each choice', () => {
    expect([5, 10, 15, 20, 30, 45, 60, 90, 120].map((minutes) => goalChoiceText(e, minutes))).toEqual([
      '5 minutes',
      '10 minutes',
      '15 minutes',
      '20 minutes',
      '30 minutes',
      '45 minutes',
      '1 hour',
      '1 hour 30 minutes',
      '2 hours',
    ])
  })

  it('confirms a saved goal', () => {
    expect(goalSavedText(e, 30)).toBe('Saved. Your goal is 30 minutes a day from today.')
    expect(goalSavedText(e, 60)).toBe('Saved. Your goal is 1 hour a day from today.')
  })
})

describe('yearGoalLine', () => {
  it('reads the count against the goal for the year, in books or hours', () => {
    expect(yearGoalText(e, { done: 7, goal: 24, met: false, ahead: 0 }, 'books', 2026)).toBe('7 of 24 books in 2026')
    expect(yearGoalText(e, { done: 112, goal: 200, met: false, ahead: 0 }, 'hours', 2026)).toBe(
      '112 of 200 hours in 2026',
    )
    expect(yearGoalText(e, { done: 0, goal: 1, met: false, ahead: 0 }, 'books', 2027)).toBe('0 of 1 book in 2027')
    expect(yearGoalText(e, { done: 1_204, goal: 1_000, met: true, ahead: 0 }, 'hours', 2026)).toBe(
      '1,204 of 1,000 hours in 2026',
    )
  })
})

describe('paceLine', () => {
  it('says on track, behind, ahead or met, in books or hours', () => {
    expect(paceText(e, { done: 12, goal: 24, met: false, ahead: 0 }, 'books')).toBe('On track')
    expect(paceText(e, { done: 10, goal: 24, met: false, ahead: -2 }, 'books')).toBe('2 books behind')
    expect(paceText(e, { done: 11, goal: 24, met: false, ahead: -1 }, 'books')).toBe('1 book behind')
    expect(paceText(e, { done: 15, goal: 24, met: false, ahead: 3 }, 'books')).toBe('3 books ahead')
    expect(paceText(e, { done: 99, goal: 200, met: false, ahead: 1 }, 'hours')).toBe('1 hour ahead')
    expect(paceText(e, { done: 80, goal: 200, met: false, ahead: -18 }, 'hours')).toBe('18 hours behind')
    expect(paceText(e, { done: 24, goal: 24, met: true, ahead: 12 }, 'books')).toBe('Goal met')
  })
})

describe('yearGoalSavedLine', () => {
  it('names the goals that are set, or says there is none', () => {
    expect(yearGoalSavedText(e, { year: 2026, books: 24, hours: 200 })).toBe(
      'Saved. Your 2026 goals are 24 books and 200 hours.',
    )
    expect(yearGoalSavedText(e, { year: 2026, books: 1, hours: null })).toBe('Saved. Your 2026 goal is 1 book.')
    expect(yearGoalSavedText(e, { year: 2026, books: null, hours: 1 })).toBe('Saved. Your 2026 goal is 1 hour.')
    expect(yearGoalSavedText(e, { year: 2026, books: null, hours: null })).toBe(
      'Saved. You have no yearly goal for 2026.',
    )
  })
})

describe('the errors', () => {
  it('have a sentence for every code', () => {
    expect(sayAll(GOAL_ERRORS)).toEqual({
      invalid: 'That goal isn’t one of the choices.',
      signed_out: 'Sign in again to change your goal.',
      failed: 'Couldn’t save your goal. Try again.',
    })
    expect((['invalid', 'signed_out', 'failed'] as const).map((problem) => yearGoalErrorText(e, problem))).toEqual([
      'Enter whole numbers: up to 1,000 books and 5,000 hours.',
      'Sign in again to change your goals.',
      'Couldn’t save your goals. Try again.',
    ])
    expect(sayAll(FINISHED_ERRORS)).toEqual({
      not_found: 'That book isn’t in your library any more.',
      signed_out: 'Sign in again to change that.',
      invalid: 'Couldn’t change that. Try again.',
      failed: 'Couldn’t change that. Try again.',
    })
  })
})

describe('time by book', () => {
  it('counts the sessions and names the last day read', () => {
    expect(bookTimeText(e, 4, '2026-12-02')).toBe('4 sessions · last read 2 December')
    expect(bookTimeText(e, 1, '2026-01-31')).toBe('1 session · last read 31 January')
    expect(bookTimeText(e, 1200, '2026-05-09')).toBe('1,200 sessions · last read 9 May')
  })

  it('says from which day time is split by book', () => {
    expect(unsplitText(e, '2026-12-04')).toBe('Time from before 4 December 2026 isn’t split by book.')
  })
})

describe('recent sessions', () => {
  it('name the kind, the book or “A book”, and the speed', () => {
    expect([e._(SESSION_KINDS.reading), e._(SESSION_KINDS.listening)]).toEqual(['Reading', 'Listening'])
    expect(sessionBookTitle(e, 'Emma')).toBe('Emma')
    expect(sessionBookTitle(e, null)).toBe('A book')
    expect(sessionSpeedText(e, 250)).toBe('250 words a minute')
    expect(sessionSpeedText(e, 1)).toBe('1 word a minute')
  })
})

describe('the reading speed', () => {
  it('reads the account’s words a minute, or asks for a few pages first', () => {
    expect(speedText(e, { wordsPerMinute: 245, days: 90 })).toBe('About 245 words a minute, over the last 90 days')
    expect(speedText(e, { wordsPerMinute: 1000, days: 90 })).toBe('About 1,000 words a minute, over the last 90 days')
    expect(speedText(e, null)).toBe('Read a few pages to see your speed.')
  })

  it('is named in the page’s introduction, with time by book', () => {
    expect(e._(STATS_INTRO)).toBe(
      'Time you spend reading and listening while signed in, on every device, by your local day and by book.',
    )
  })
})

describe('the stats in the pseudo-locale', () => {
  it('leave no English', () => {
    const x = testI18n('en-XA')
    const pace = { done: 7, goal: 24, met: false, ahead: -2 }
    const texts = [
      durationText(x, 3_900),
      todayText(x, 600, 15, false),
      todayText(x, 1_200, 15, true),
      streakText(x, 4, false, 180),
      bestText(x, 3) ?? '',
      dayLabel(x, '2026-11-17', '2026-11-21'),
      dayName(x, '2026-11-16', 1_380, true),
      dayName(x, '2026-11-01', 0, false),
      bookTimeText(x, 4, '2026-12-02'),
      unsplitText(x, '2026-12-04'),
      speedText(x, { wordsPerMinute: 250, days: 90 }),
      speedText(x, null),
      sessionBookTitle(x, null),
      sessionSpeedText(x, 250),
      totalsText(x, { reading: 600, listening: 600 }),
      finishedCountText(x, 2),
      finishedDateText(x, '2025-06-30T09:00:00Z', new Date(2026, 1, 1)),
      finishedReadsText(x, 3) ?? '',
      goalSavedText(x, 90),
      yearGoalText(x, pace, 'hours', 2026),
      paceText(x, pace, 'books'),
      paceText(x, { ...pace, ahead: 0 }, 'books'),
      paceText(x, { ...pace, met: true }, 'books'),
      yearGoalSavedText(x, { year: 2026, books: 2, hours: 3 }),
      yearGoalSavedText(x, { year: 2026, books: null, hours: null }),
      yearGoalErrorText(x, 'invalid'),
      unfinishedText(x, 'Éḿḿá'),
    ]
    expect(untranslatedWords(texts)).toEqual([])
  })
})
