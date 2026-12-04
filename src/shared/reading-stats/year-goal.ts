import { type Day, daysBetween } from './days.ts'

/** How far along a yearly goal is: `ahead` is the count above the year's linear pace, negative when behind. */
export interface YearPace {
  done: number
  goal: number
  met: boolean
  ahead: number
}

/** Today's place in its year, counting from 1 on 1 January, and the year's length in days. */
function dayOfYear(today: Day): { day: number; days: number } {
  const year = today.slice(0, 4)
  return {
    day: daysBetween(`${year}-01-01`, today) + 1,
    days: daysBetween(`${year}-01-01`, `${Number(year) + 1}-01-01`),
  }
}

/** The share of the year gone by the end of today: 1 / 365 on 1 January, 1 on 31 December. */
export function yearFraction(today: Day): number {
  const { day, days } = dayOfYear(today)
  return day / days
}

/**
 * The pace of a yearly goal: the count expected by the end of today is `floor(goal × yearFraction(today))`. It is worked
 * out as `floor(goal × day / days)`, in whole numbers, rather than by calling `yearFraction`: the fraction is rounded in
 * floating point, so a count exactly on pace could read as one behind.
 */
export function paceOf(done: number, goal: number, today: Day): YearPace {
  const { day, days } = dayOfYear(today)
  const expected = Math.floor((goal * day) / days)
  return { done, goal, met: done >= goal, ahead: done - expected }
}
