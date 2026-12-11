import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import { bookLine, dayLabel, dueLabel, nextDueLine } from '~/client/features/flashcards/dates'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const now = new Date(2026, 10, 9, 12, 0)
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m, d, h).toISOString()
const english = testI18n('en')
const say = (message: MessageDescriptor) => english._(message)

describe('dates', () => {
  it('shows the day and short month, with the year only outside this year', () => {
    expect(dayLabel(at(2026, 10, 14), now, 'en')).toBe('14 Nov')
    expect(dayLabel(at(2027, 0, 3), now, 'en')).toBe('3 Jan 2027')
  })

  it('says Due now for a time that has come, else when the next review is', () => {
    expect(say(dueLabel(at(2026, 10, 9, 11), now, 'en'))).toBe('Due now')
    expect(say(dueLabel(now.toISOString(), now, 'en'))).toBe('Due now')
    expect(say(dueLabel(at(2026, 10, 14), now, 'en'))).toBe('Next review 14 Nov')
  })

  it('gives a book’s line with its due count, or when the next card is due', () => {
    expect(say(bookLine({ cards: 12, due: 3, nextDueAt: at(2026, 10, 1) }, now, 'en'))).toBe('12 cards · 3 due')
    expect(say(bookLine({ cards: 1, due: 0, nextDueAt: at(2026, 10, 14) }, now, 'en'))).toBe('1 card · next due 14 Nov')
    expect(say(bookLine({ cards: 1200, due: 1000, nextDueAt: at(2026, 10, 1) }, now, 'en'))).toBe(
      '1,200 cards · 1,000 due',
    )
  })

  it('says when the next card is due, before and after a session', () => {
    expect(say(nextDueLine(at(2026, 10, 14), now, false, 'en'))).toBe('Nothing due. Next card due on 14 Nov.')
    expect(say(nextDueLine(at(2026, 10, 14), now, true, 'en'))).toBe('Done for now. Next card due on 14 Nov.')
    expect(say(nextDueLine(null, now, true, 'en'))).toBe('Done for now. You’ve reviewed every card.')
    expect(say(nextDueLine(null, now, false, 'en'))).toBe('No cards in this book yet.')
  })

  it('leaves no English in the pseudo-locale', () => {
    const pseudo = testI18n('en-XA')
    const lines = [
      dueLabel(at(2026, 10, 14), now, 'en-XA'),
      bookLine({ cards: 2, due: 0, nextDueAt: at(2027, 10, 1) }, now, 'en-XA'),
      nextDueLine(at(2026, 10, 14), now, true, 'en-XA'),
    ]
    expect(untranslatedWords(lines.map((line) => pseudo._(line)))).toEqual([])
  })
})
