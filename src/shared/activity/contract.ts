import type { ActivityFilter } from './filter.ts'

/** One event as the Activity page shows it. */
export interface ActivityEventView {
  id: string
  at: string
  /** The account's name, or null for an event with no account, or one whose account was deleted. */
  username: string | null
  event: string
  ip: string | null
  detail: [string, string][]
}

export interface ActivityPageView {
  filter: ActivityFilter
  /** The zone the days are read in and the times shown in: the viewer's, or UTC when none is known. */
  timeZone: string
  events: ActivityEventView[]
  /** The cursor of the next, older page, or null on the last. */
  next: string | null
  /** `ip` when the IP filter isn't an address or a range of them, so nothing is listed. */
  problem: 'ip' | null
}
