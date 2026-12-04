import { describe, expect, it } from 'vitest'
import { privateBookSlug } from '~/shared/content/book-slug'
import {
  effectiveStatus,
  isReadingStatus,
  MAX_READS_PER_BOOK,
  parseStatusBody,
  READING_STATUSES,
  STATUS_LABELS,
} from '~/shared/reading-status/status'

const PRIVATE = privateBookSlug('6f1c0000-0000-4000-8000-000000000000')
const at = (minute: number) => Date.UTC(2026, 11, 4, 9, minute)

describe('the statuses', () => {
  it('are four, each with its label, and only they pass the check', () => {
    expect(READING_STATUSES).toEqual(['to_read', 'reading', 'finished', 'did_not_finish'])
    expect(STATUS_LABELS).toEqual({
      to_read: 'To read',
      reading: 'Reading',
      finished: 'Finished',
      did_not_finish: 'Did not finish',
    })
    for (const status of READING_STATUSES) expect(isReadingStatus(status)).toBe(true)
    for (const other of ['done', 'Reading', '', null, 1, undefined]) expect(isReadingStatus(other)).toBe(false)
    expect(MAX_READS_PER_BOOK).toBe(100)
  })
})

describe('effectiveStatus', () => {
  it('keeps a stored finished, did not finish or reading, whatever the place', () => {
    for (const status of ['finished', 'did_not_finish', 'reading'] as const) {
      expect(effectiveStatus({ status, changedAt: at(1) }, at(5))).toBe(status)
      expect(effectiveStatus({ status, changedAt: at(5) }, at(1))).toBe(status)
      expect(effectiveStatus({ status, changedAt: at(1) }, null)).toBe(status)
    }
  })

  it('moves a stored to read on to reading only when the book was opened after it was chosen', () => {
    expect(effectiveStatus({ status: 'to_read', changedAt: at(1) }, at(2))).toBe('reading')
    expect(effectiveStatus({ status: 'to_read', changedAt: at(2) }, at(2))).toBe('to_read')
    expect(effectiveStatus({ status: 'to_read', changedAt: at(3) }, at(2))).toBe('to_read')
    expect(effectiveStatus({ status: 'to_read', changedAt: at(3) }, null)).toBe('to_read')
  })

  it('counts a book with no row as reading when it has a place, and as no status when it hasn’t', () => {
    expect(effectiveStatus(null, at(1))).toBe('reading')
    expect(effectiveStatus(null, null)).toBeNull()
  })
})

describe('parseStatusBody', () => {
  it('takes a book with a status or null, and a book to read again', () => {
    for (const status of READING_STATUSES) {
      expect(parseStatusBody({ book: 'the-prophet', status })).toEqual({ book: 'the-prophet', status })
    }
    expect(parseStatusBody({ book: PRIVATE, status: null })).toEqual({ book: PRIVATE, status: null })
    expect(parseStatusBody({ book: PRIVATE, intent: 'read_again' })).toEqual({ book: PRIVATE, intent: 'read_again' })
  })

  it('refuses another status or intent, both at once, an extra or missing field, a bad slug and a non-object', () => {
    for (const body of [
      { book: 'the-prophet', status: 'done' },
      { book: 'the-prophet', status: undefined },
      { book: 'the-prophet', intent: 'finish' },
      { book: 'the-prophet', status: 'reading', intent: 'read_again' },
      { book: 'the-prophet', status: 'reading', at: 1 },
      { book: 'the-prophet' },
      { status: 'reading' },
      { book: 'Not A Slug', status: 'reading' },
      { book: 'u-not-a-uuid', status: 'reading' },
      { book: 'x'.repeat(201), status: 'reading' },
      null,
      'the-prophet',
      ['the-prophet', 'reading'],
    ]) {
      expect(parseStatusBody(body)).toBeNull()
    }
  })
})
