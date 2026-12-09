import type { CalendarDay } from '~/shared/reading-stats/contract'
import { MONTH_NAMES } from '~/shared/reading-stats/year-copy'
import { formatDuration } from './stats-copy'

/** How dark a day's cell is: 0 for none, then under half the goal, under the goal, the goal met, twice the goal. */
export type CalendarLevel = 0 | 1 | 2 | 3 | 4

export function calendarLevel({ seconds, goalMinutes }: Pick<CalendarDay, 'seconds' | 'goalMinutes'>): CalendarLevel {
  const goalSeconds = goalMinutes * 60
  if (seconds <= 0) return 0
  if (seconds >= goalSeconds * 2) return 4
  if (seconds >= goalSeconds) return 3
  return seconds * 2 >= goalSeconds ? 2 : 1
}

/** A column of the calendar: a week from Sunday, and its month's initial when a month's label goes above it. */
export interface CalendarWeek {
  month: string | null
  days: CalendarDay[]
}

const monthOf = (day: string) => Number(day.slice(5, 7))

/**
 * The days, which start on a Sunday, cut into weeks. The first week, and each week whose Sunday is in another month
 * than the week before's, carries that month's initial.
 */
export function calendarWeeks(days: readonly CalendarDay[]): CalendarWeek[] {
  const weeks: CalendarWeek[] = []
  for (let i = 0; i < days.length; i += 7) {
    const week = days.slice(i, i + 7)
    const sunday = week[0]?.day ?? ''
    const before = weeks.at(-1)?.days[0]?.day
    const starts = before === undefined || monthOf(before) !== monthOf(sunday)
    weeks.push({ month: starts ? (MONTH_NAMES[monthOf(sunday) - 1]?.charAt(0) ?? null) : null, days: week })
  }
  return weeks
}

/** One row of the calendar's table for screen readers: "March 2026" and "14 days, 9 h 20 min". */
export interface MonthRow {
  month: string
  label: string
  line: string
}

/** Each month in the days, oldest first: how many days had any time, and the time in all. */
export function monthRows(days: readonly CalendarDay[]): MonthRow[] {
  const months = new Map<string, { read: number; seconds: number }>()
  for (const { day, seconds } of days) {
    const month = day.slice(0, 7)
    const sums = months.get(month) ?? { read: 0, seconds: 0 }
    if (seconds > 0) sums.read++
    sums.seconds += seconds
    months.set(month, sums)
  }
  return [...months].map(([month, { read, seconds }]) => ({
    month,
    label: `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`,
    line: `${read.toLocaleString('en-GB')} ${read === 1 ? 'day' : 'days'}, ${formatDuration(seconds)}`,
  }))
}
