import { describe, expect, it } from 'vitest'
import {
  finishedLine,
  NO_STATUS,
  placeLabel,
  problemMessage,
  READ_AGAIN,
  READING_AGAIN,
  STATUS_LABEL,
  STATUS_NAMES,
  STATUS_UNAVAILABLE,
  STOPPED,
} from '~/client/features/reading-status/status-text'
import { READING_STATUSES } from '~/shared/reading-status/status'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const pseudo = testI18n('en-XA')

describe('status text', () => {
  it('says when the book was finished, in the page’s locale, and how many times once it was read more than once', () => {
    const third = new Date(2026, 11, 3, 12).toISOString()
    expect(english._(finishedLine(third, 1, 'en-GB'))).toBe('Finished 3 Dec 2026')
    expect(english._(finishedLine(third, 0, 'en-GB'))).toBe('Finished 3 Dec 2026')
    expect(english._(finishedLine(third, 2, 'en-GB'))).toBe('Finished 3 Dec 2026 · read 2 times')
    expect(english._(finishedLine(third, 1, 'de'))).toBe('Finished 3. Dez. 2026')
    expect(english._(finishedLine(null, 1, 'en-GB'))).toBe('Finished')
    expect(english._(finishedLine(null, 3, 'en-GB'))).toBe('Finished · read 3 times')
  })

  it('names each status', () => {
    expect(READING_STATUSES.map((status) => english._(STATUS_NAMES[status]))).toEqual([
      'To read',
      'Reading',
      'Finished',
      'Did not finish',
    ])
  })

  it('reads the place a reader stopped at, a printed page or a chapter’s page, or nothing it doesn’t know', () => {
    const at = (label: string) => {
      const message = placeLabel(label)
      return message && english._(message)
    }
    expect(at('p. 12')).toBe('p. 12')
    expect(at('Ch. 3 · p. 2')).toBe('Ch. 3 · p. 2')
    expect(at('Chapter one')).toBeNull()
  })

  it('says what went wrong in the reader’s words', () => {
    expect(english._(problemMessage('signed_out'))).toBe('Your session ended.')
    expect(english._(problemMessage('not_found'))).toBe('This book is no longer available.')
    expect(english._(problemMessage('invalid'))).toBe(
      'That book isn’t finished any more. Reload the page to see its status.',
    )
    expect(english._(problemMessage('failed'))).toBe('Couldn’t save your reading status. Try again.')
    expect(english._(problemMessage('offline'))).toBe('Couldn’t save your reading status. Try again.')
  })

  it('has the control’s fixed words', () => {
    expect(
      [STATUS_LABEL, NO_STATUS, READ_AGAIN, READING_AGAIN, STOPPED, STATUS_UNAVAILABLE].map((m) => english._(m)),
    ).toEqual([
      'Status',
      'No status',
      'Read again',
      'Reading again',
      'Stopped',
      'Your reading status can’t be loaded right now.',
    ])
  })

  it('leaves no English in the pseudo-locale', () => {
    const texts = [
      ...[STATUS_LABEL, NO_STATUS, READ_AGAIN, READING_AGAIN, STOPPED, STATUS_UNAVAILABLE],
      ...READING_STATUSES.map((status) => STATUS_NAMES[status]),
      ...(['signed_out', 'not_found', 'invalid', 'failed'] as const).map(problemMessage),
      finishedLine(null, 2, 'en-XA'),
      finishedLine('2026-12-03T12:00:00Z', 2, 'en-XA'),
      placeLabel('Ch. 3 · p. 2') ?? NO_STATUS,
      placeLabel('p. 4') ?? NO_STATUS,
    ].map((message) => pseudo._(message))
    expect(untranslatedWords(texts)).toEqual([])
  })
})
