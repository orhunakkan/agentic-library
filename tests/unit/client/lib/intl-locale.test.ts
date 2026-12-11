import { describe, expect, it } from 'vitest'
import { intlLocale } from '~/client/lib/intl-locale'

describe('intlLocale', () => {
  it('formats Folio’s English as British English, as it always has', () => {
    expect(intlLocale('en')).toBe('en-GB')
    expect(
      new Date(Date.UTC(2026, 11, 3)).toLocaleDateString(intlLocale('en'), { dateStyle: 'medium', timeZone: 'UTC' }),
    ).toBe('3 Dec 2026')
  })

  it('formats every other locale as that locale', () => {
    expect(intlLocale('en-XA')).toBe('en-XA')
    expect(intlLocale('de')).toBe('de')
    expect(intlLocale('pt-BR')).toBe('pt-BR')
  })
})
