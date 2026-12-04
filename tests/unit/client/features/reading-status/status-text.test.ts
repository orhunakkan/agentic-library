import { describe, expect, it } from 'vitest'
import {
  finishedLine,
  NO_STATUS,
  problemText,
  READ_AGAIN,
  READING_AGAIN,
  STATUS_LABEL,
  STATUS_UNAVAILABLE,
  STOPPED,
  STOPPED_AT,
} from '~/client/features/reading-status/status-text'

describe('status text', () => {
  it('says when the book was finished, and how many times once it was read more than once', () => {
    const third = new Date(2026, 11, 3, 12).toISOString()
    expect(finishedLine(third, 1)).toBe('Finished 3 Dec 2026')
    expect(finishedLine(third, 0)).toBe('Finished 3 Dec 2026')
    expect(finishedLine(third, 2)).toBe('Finished 3 Dec 2026 · read 2 times')
    expect(finishedLine(null, 1)).toBe('Finished')
  })

  it('says what went wrong in the reader’s words', () => {
    expect(problemText('signed_out')).toBe('Your session ended.')
    expect(problemText('not_found')).toBe('This book is no longer available.')
    expect(problemText('invalid')).toBe('That book isn’t finished any more. Reload the page to see its status.')
    expect(problemText('failed')).toBe('Couldn’t save your reading status. Try again.')
    expect(problemText('offline')).toBe('Couldn’t save your reading status. Try again.')
  })

  it('has the control’s fixed words', () => {
    expect([STATUS_LABEL, NO_STATUS, READ_AGAIN, READING_AGAIN, STOPPED_AT, STOPPED, STATUS_UNAVAILABLE]).toEqual([
      'Status',
      'No status',
      'Read again',
      'Reading again',
      'Stopped at',
      'Stopped',
      'Your reading status can’t be loaded right now.',
    ])
  })
})
