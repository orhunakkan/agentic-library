import type { StatusProblem } from './status-client'

export const STATUS_LABEL = 'Status'
export const NO_STATUS = 'No status'
export const READ_AGAIN = 'Read again'
export const READING_AGAIN = 'Reading again'
export const STOPPED_AT = 'Stopped at'
export const STOPPED = 'Stopped'
export const STATUS_UNAVAILABLE = 'Your reading status can’t be loaded right now.'

/** When the reader last finished the book, with how many times once they read it more than once. */
export function finishedLine(finishedAt: string | null, reads: number): string {
  const date = finishedAt
    ? ` ${new Date(finishedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`
    : ''
  return `Finished${date}${reads > 1 ? ` · read ${reads.toLocaleString('en-GB')} times` : ''}`
}

export function problemText(problem: StatusProblem): string {
  switch (problem) {
    case 'signed_out':
      return 'Your session ended.'
    case 'not_found':
      return 'This book is no longer available.'
    case 'invalid':
      return 'That book isn’t finished any more. Reload the page to see its status.'
    default:
      return 'Couldn’t save your reading status. Try again.'
  }
}
