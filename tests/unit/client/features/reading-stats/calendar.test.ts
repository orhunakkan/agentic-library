import { describe, expect, it } from 'vitest'
import { calendarLevel, calendarWeeks, monthRows } from '~/client/features/reading-stats/calendar'
import { addDays } from '~/shared/reading-stats/days'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const e = testI18n('en')

const day = (date: string, seconds: number, goalMinutes = 20) => ({
  day: date,
  seconds,
  goalMinutes,
  met: seconds >= goalMinutes * 60,
})

describe('calendarLevel', () => {
  it('shades a day by its time against that day’s goal', () => {
    expect(calendarLevel(day('2026-11-01', 0))).toBe(0)
    expect(calendarLevel(day('2026-11-01', 1))).toBe(1)
    expect(calendarLevel(day('2026-11-01', 599))).toBe(1)
    expect(calendarLevel(day('2026-11-01', 600))).toBe(2)
    expect(calendarLevel(day('2026-11-01', 1199))).toBe(2)
    expect(calendarLevel(day('2026-11-01', 1200))).toBe(3)
    expect(calendarLevel(day('2026-11-01', 2399))).toBe(3)
    expect(calendarLevel(day('2026-11-01', 2400))).toBe(4)
    expect(calendarLevel(day('2026-11-01', 600, 5))).toBe(4)
  })
})

/** `n` days from `first`, with no time. */
const run = (first: string, n: number) => Array.from({ length: n }, (_, i) => day(addDays(first, i), 0))

describe('calendarWeeks', () => {
  it('cuts the days into weeks from Sunday, the last one up to today', () => {
    const weeks = calendarWeeks(run('2026-02-15', 24), 'en')
    expect(weeks.map((week) => [week.days.length, week.days[0]?.day])).toEqual([
      [7, '2026-02-15'],
      [7, '2026-02-22'],
      [7, '2026-03-01'],
      [3, '2026-03-08'],
    ])
  })

  it('marks the first week, and each week whose Sunday starts another month, with the month’s initial', () => {
    expect(calendarWeeks(run('2026-02-15', 24), 'en').map((week) => week.month)).toEqual(['F', null, 'M', null])
    expect(calendarWeeks(run('2026-07-26', 14), 'en').map((week) => week.month)).toEqual(['J', 'A'])
  })
})

describe('monthRows', () => {
  it('sums each month’s days read and time, oldest first, with every month in the range', () => {
    const rows = monthRows(
      [
        day('2026-02-27', 0),
        day('2026-02-28', 600),
        day('2026-03-01', 3600),
        day('2026-03-02', 30),
        day('2026-03-03', 28_800),
        day('2026-04-01', 0),
      ],
      e,
    )
    expect(rows).toEqual([
      { month: '2026-02', label: 'February 2026', line: '1 day, 10 min' },
      { month: '2026-03', label: 'March 2026', line: '3 days, 9 h' },
      { month: '2026-04', label: 'April 2026', line: '0 days, 0 min' },
    ])
  })
})

describe('the calendar in the pseudo-locale', () => {
  it('names the months and their days in the page’s language', () => {
    const x = testI18n('en-XA')
    const rows = monthRows([day('2026-02-27', 600)], x)
    const weeks = calendarWeeks(run('2026-02-15', 24), 'en-XA')
    expect(untranslatedWords(rows.flatMap((row) => [row.label, row.line]))).toEqual([])
    expect(weeks.map((week) => week.month).filter((month) => month !== null && /^[A-Z]$/.test(month))).toEqual([])
  })
})
