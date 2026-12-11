import { describe, expect, it } from 'vitest'
import { formatDate, formatList, formatNumber, formatShortDate, inPage } from '~/shared/i18n/intl-format'
import { shortDate } from '~/shared/lib/site'

const DAY = '2026-12-05T10:30:00Z'
const SHORT: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }

describe('formatting for a page', () => {
  it('formats a date in English as the account pages always have', () => {
    expect(formatDate('en', DAY, SHORT)).toBe('5 Dec 2026')
    expect(formatDate('en', new Date(DAY), { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })).toBe('10:30')
  })

  it('formats a date in the page’s own language', () => {
    expect(formatDate('de', DAY, SHORT)).toBe('5. Dez. 2026')
  })

  it('accents the letters of a date in the pseudo-locale, as its messages are, and leaves the digits', () => {
    const date = formatDate('en-XA', DAY, SHORT)
    expect(date).toMatch(/5.*2026/)
    expect(date).not.toMatch(/[A-Za-z]/)
  })

  it('formats numbers in the page’s language', () => {
    expect(formatNumber('en', 12345)).toBe('12,345')
    expect(formatNumber('en-XA', 12345)).toBe('12,345')
    expect(formatNumber('de', 12345.5)).toBe('12.345,5')
  })

  it('leaves text alone outside the pseudo-locale', () => {
    expect(inPage('en', 'Dec')).toBe('Dec')
    expect(inPage('de', 'Dez.')).toBe('Dez.')
    expect(inPage('en-XA', 'Dec AM')).not.toMatch(/[A-Za-z]/)
  })
})

describe('formatShortDate', () => {
  it('writes a day in English as shortDate does, in UTC', () => {
    for (const when of ['2026-12-05T23:30:00Z', '2026-01-01', '2026-03-14T09:00:00Z'])
      expect(formatShortDate('en', when)).toBe(shortDate(when))
  })

  it('writes September in English as Sep, as shortDate does, not ICU’s Sept', () => {
    expect(formatShortDate('en', '2026-09-05')).toBe('5 Sep 2026')
    expect(formatShortDate('en', new Date('2026-09-30T23:30:00Z'))).toBe('30 Sep 2026')
  })

  it('writes it in the page’s language', () => {
    expect(formatShortDate('de', '2026-12-05')).toBe('5. Dez. 2026')
  })
})

describe('formatList', () => {
  const OR: Intl.ListFormatOptions = { type: 'disjunction' }
  const COMMAS: Intl.ListFormatOptions = { type: 'unit', style: 'short' }

  it('joins a list in English as Folio always has', () => {
    expect([['a'], ['a', 'b'], ['a', 'b', 'c']].map((items) => formatList('en', items, OR))).toEqual([
      'a',
      'a or b',
      'a, b or c',
    ])
    expect([['a'], ['a', 'b'], ['a', 'b', 'c', 'd']].map((items) => formatList('en', items, COMMAS))).toEqual([
      'a',
      'a, b',
      'a, b, c, d',
    ])
  })

  it('joins it in the page’s language', () => {
    expect(formatList('de', ['a', 'b', 'c'], OR)).toBe('a, b oder c')
  })

  it('accents the words it adds in the pseudo-locale, and leaves the items as they are', () => {
    expect(formatList('en-XA', ['Ada', 'Bob'], OR)).toBe(`Ada ${inPage('en-XA', 'or')} Bob`)
  })
})
