import { type Day, isDay } from '../reading-stats/days.ts'
import { EVENT_GROUPS, isAuditEvent } from './events.ts'

/** The most events one CSV download holds: the newest that match. */
export const ACTIVITY_EXPORT_MAX = 10_000

/** The longest account name, as `USERNAME_PATTERN` allows. */
const USER_MAX = 32
/** Room for an IPv6 address with a range, such as `2001:0db8:0000:0000:0000:ffff:0000:0000/128`. */
export const IP_MAX = 49
/** Longer than any cursor the page writes. */
const CURSOR_MAX = 200
const BASE64URL = /^[A-Za-z0-9_-]+$/

/**
 * What the Activity page narrows the audit log by, as its GET form and links write it: an account's name, an event or
 * a group of them (`login.`), an IP address or range, the first and last day, and where the last page ended. The IP is
 * checked on the server, which says when it isn't one.
 */
export interface ActivityFilter {
  user?: string
  event?: string
  ip?: string
  from?: Day
  to?: Day
  after?: string
}

/**
 * The query string's text for `value`. The router reads `?user=1984` as the number 1984 and `?user=true` as a boolean,
 * so those count as text too.
 */
function textOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return undefined
}

const within = (text: string | undefined, max: number) => (text && text.length <= max ? text : undefined)

/**
 * A day the filter can use: from 1970 to 9998, as a day after 9999-12-31 is a year Postgres's timestamps can't hold,
 * and the last day's end is the next day's start.
 */
const isFilterDay = (value: unknown): value is Day => isDay(value) && value >= '1970-01-01' && value <= '9998-12-31'

/** The filter in a query string, as the router or a form reads it. Anything malformed is dropped. */
export function parseActivityFilter(search: Record<string, unknown>): ActivityFilter {
  const filter: ActivityFilter = {}
  const user = within(textOf(search.user)?.toLowerCase(), USER_MAX)
  if (user) filter.user = user
  const event = textOf(search.event)
  if (event && (isAuditEvent(event) || EVENT_GROUPS.includes(event))) filter.event = event
  const ip = within(textOf(search.ip), IP_MAX)
  if (ip) filter.ip = ip
  if (isFilterDay(search.from)) filter.from = search.from
  if (isFilterDay(search.to)) filter.to = search.to
  const after = within(textOf(search.after), CURSOR_MAX)
  if (after && BASE64URL.test(after)) filter.after = after
  return filter
}

/** Whether the filter narrows the list, rather than only paging through it. */
export const isFiltering = (filter: ActivityFilter): boolean =>
  [filter.user, filter.event, filter.ip, filter.from, filter.to].some((value) => value !== undefined)
