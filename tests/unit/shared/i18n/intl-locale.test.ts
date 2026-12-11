import { describe, expect, it } from 'vitest'
import { intlLocale } from '~/shared/i18n/intl-locale'

describe('intlLocale', () => {
  it('writes Folio’s English dates and numbers as British English', () => {
    expect(intlLocale('en')).toBe('en-GB')
    const date = new Date('2026-11-09T00:00:00Z')
    expect(date.toLocaleDateString(intlLocale('en'), { day: 'numeric', month: 'short', timeZone: 'UTC' })).toBe('9 Nov')
  })

  it('leaves every other locale as it is, the pseudo-locale included', () => {
    expect(intlLocale('en-XA')).toBe('en-XA')
    expect(intlLocale('de')).toBe('de')
    expect(intlLocale('en-US')).toBe('en-US')
  })
})
