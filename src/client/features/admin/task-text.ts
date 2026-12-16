import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { formatCount } from '~/shared/i18n/intl-format'
import { LATE_AFTER_INTERVALS, type TaskName, type TaskStatusView } from '~/shared/system/tasks'

/**
 * What the System page calls each scheduled task and says it does. The server sends only the task's name, so the
 * page can say it in the reader's language.
 */
export const TASK_TEXT: Record<TaskName, { title: MessageDescriptor; about: MessageDescriptor }> = {
  sweeps: {
    title: msg`Clean-up`,
    about: msg`Deletes what has expired, such as old sessions, sign-up links and keys, emailed files after 30 days, and activity older than a year.`,
  },
  feeds: { title: msg`Feeds`, about: msg`Checks the feeds readers follow for new posts.` },
  'search index': {
    title: msg`Search index`,
    about: msg`Indexes the text of books imported before full-text search.`,
  },
  webhooks: { title: msg`Webhooks`, about: msg`Sends readers’ webhooks, and tries again those that failed.` },
  transcripts: {
    title: msg`Transcripts`,
    about: msg`Goes on transcribing readers’ audiobooks, and tries again what failed.`,
  },
}

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

/** A span of time in whole hours when it is whole hours, else in minutes. */
const spanOf = (ms: number) =>
  ms % HOUR === 0
    ? { unit: 'hour' as const, count: ms / HOUR }
    : { unit: 'minute' as const, count: Math.round(ms / MINUTE) }

/** How often a task runs, for a page in `locale`: “Runs every hour.”, “Runs every 2 minutes.” */
export function everyText(locale: string, everyMs: number): MessageDescriptor {
  const { unit, count } = spanOf(everyMs)
  const span = formatCount(locale, count)
  return unit === 'hour'
    ? msg`${plural(count, { one: 'Runs every hour.', other: `Runs every ${span} hours.` })}`
    : msg`${plural(count, { one: 'Runs every minute.', other: `Runs every ${span} minutes.` })}`
}

/**
 * How a task is doing, as its badge says it on a page in `locale`; a late task says for how long it hasn't succeeded.
 */
export function healthText(locale: string, task: Pick<TaskStatusView, 'health' | 'everyMs'>): MessageDescriptor {
  if (task.health === 'ok') return msg`Running`
  if (task.health === 'waiting') return msg`Not run yet`
  if (task.health === 'failing') return msg`Failing, no success yet`
  const { unit, count } = spanOf(LATE_AFTER_INTERVALS * task.everyMs)
  const span = formatCount(locale, count)
  return unit === 'hour'
    ? msg`${plural(count, { one: 'No success in an hour', other: `No success in ${span} hours` })}`
    : msg`${plural(count, { one: 'No success in a minute', other: `No success in ${span} minutes` })}`
}

/** How many times a task has run, and how many of those failed, for a page in `locale`: “6 runs, 2 failed”. */
export function runsText(locale: string, runs: number, failures: number): MessageDescriptor {
  const runCount = formatCount(locale, runs)
  const failed = formatCount(locale, failures)
  return msg`${plural(runs, { one: `${runCount} run, ${failed} failed`, other: `${runCount} runs, ${failed} failed` })}`
}
