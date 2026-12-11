import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { formatDate } from '~/shared/i18n/intl-format'
import type { ReadingStatus } from '~/shared/reading-status/status'
import type { StatusProblem } from './status-client'

export const STATUS_LABEL = msg`Status`
export const NO_STATUS = msg`No status`
export const READ_AGAIN = msg`Read again`
export const READING_AGAIN = msg`Reading again`
export const STOPPED = msg`Stopped`
export const STATUS_UNAVAILABLE = msg`Your reading status can’t be loaded right now.`

/** Each reading status as the status menus name it. */
export const STATUS_NAMES: Record<ReadingStatus, MessageDescriptor> = {
  to_read: msg`To read`,
  reading: msg`Reading`,
  finished: msg`Finished`,
  did_not_finish: msg`Did not finish`,
}

/**
 * When the reader last finished the book, as a date in `locale`, with how many times once they read it more than
 * once.
 */
export function finishedLine(finishedAt: string | null, reads: number, locale: string): MessageDescriptor {
  const date = finishedAt ? formatDate(locale, finishedAt, { day: 'numeric', month: 'short', year: 'numeric' }) : null
  if (reads > 1)
    return date
      ? msg`Finished ${date} · ${plural(reads, { one: 'read # time', other: 'read # times' })}`
      : msg`Finished · ${plural(reads, { one: 'read # time', other: 'read # times' })}`
  return date ? msg`Finished ${date}` : msg`Finished`
}

/**
 * A place in a book as the server labels it, "p. 12" for a printed page or "Ch. 3 · p. 2" for a chapter's page, in
 * the page's language; null for a label of another shape, which is shown as it is.
 */
export function placeLabel(label: string): MessageDescriptor | null {
  const printed = /^p\. (\d+)$/.exec(label)
  if (printed) {
    const page = Number(printed[1])
    return msg`p. ${page}`
  }
  const inChapter = /^Ch\. (\d+) · p\. (\d+)$/.exec(label)
  if (inChapter) {
    const chapter = Number(inChapter[1])
    const page = Number(inChapter[2])
    return msg`Ch. ${chapter} · p. ${page}`
  }
  return null
}

export function problemMessage(problem: StatusProblem): MessageDescriptor {
  switch (problem) {
    case 'signed_out':
      return msg`Your session ended.`
    case 'not_found':
      return msg`This book is no longer available.`
    case 'invalid':
      return msg`That book isn’t finished any more. Reload the page to see its status.`
    default:
      return msg`Couldn’t save your reading status. Try again.`
  }
}
