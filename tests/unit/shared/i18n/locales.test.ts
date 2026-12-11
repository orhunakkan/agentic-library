import { describe, expect, it } from 'vitest'
import { isLocaleTag, localeName, negotiateLocale, ogLocale, pickLocale } from '~/shared/i18n/locales'

describe('negotiateLocale', () => {
  const available = ['en', 'de', 'pt-BR']

  it('takes the first language the browser asks for that has a catalogue', () => {
    expect(negotiateLocale('fr, de;q=0.8, en;q=0.5', available)).toBe('de')
  })

  it('orders by quality, not by place in the header', () => {
    expect(negotiateLocale('en;q=0.2, de;q=0.9', available)).toBe('de')
  })

  it('matches tags whatever their case', () => {
    expect(negotiateLocale('PT-br', available)).toBe('pt-BR')
  })

  it('falls back from a regional tag to its language, and from a language to one of its regions', () => {
    expect(negotiateLocale('de-AT', available)).toBe('de')
    expect(negotiateLocale('pt', available)).toBe('pt-BR')
  })

  it('takes the first entry that matches at all, exactly where it can, otherwise by its language', () => {
    expect(negotiateLocale('en-GB, de', ['en-US', 'de'])).toBe('en-US')
    expect(negotiateLocale('pt-PT, pt-BR;q=0.9', ['pt-BR', 'pt-PT'])).toBe('pt-PT')
  })

  it('skips languages refused with q=0, and the wildcard', () => {
    expect(negotiateLocale('de;q=0, *', available)).toBeNull()
  })

  it('reads the quality whatever the case of its name', () => {
    expect(negotiateLocale('de;Q=0, en', available)).toBe('en')
  })

  it('answers null when nothing matches, or there is no header', () => {
    expect(negotiateLocale('ja, ko', available)).toBeNull()
    expect(negotiateLocale(null, available)).toBeNull()
    expect(negotiateLocale('', available)).toBeNull()
  })

  it('ignores entries that are not language tags, and qualities that are not numbers', () => {
    expect(negotiateLocale('<script>, de;q=abc, en;q=0.1', available)).toBe('en')
  })

  it('reads only the first 50 entries of a long header', () => {
    const header = [...Array.from({ length: 50 }, () => 'ja'), 'de'].join(',')
    expect(negotiateLocale(header, available)).toBeNull()
  })
})

describe('pickLocale', () => {
  const available = ['en', 'de']

  it("uses the account's language first", () => {
    expect(pickLocale({ account: 'de', acceptLanguage: 'en', available })).toBe('de')
  })

  it("uses the browser's languages when the account has none, or one without a catalogue", () => {
    expect(pickLocale({ account: null, acceptLanguage: 'de', available })).toBe('de')
    expect(pickLocale({ account: 'fr', acceptLanguage: 'de', available })).toBe('de')
  })

  it("takes the pseudo-locale from the account's choice only, never from the browser", () => {
    const withPseudo = ['en', 'en-XA']
    expect(pickLocale({ account: 'en-XA', acceptLanguage: null, available: withPseudo })).toBe('en-XA')
    expect(pickLocale({ account: null, acceptLanguage: 'en-XA', available: withPseudo })).toBe('en')
  })

  it('falls back to English', () => {
    expect(pickLocale({ account: null, acceptLanguage: 'ja', available })).toBe('en')
  })
})

describe('isLocaleTag', () => {
  it('accepts language tags and refuses anything else', () => {
    expect(['en', 'de-AT', 'en-XA', 'zh-Hant-TW'].filter(isLocaleTag)).toHaveLength(4)
    expect(['', 'e', 'english', 'en_US', 'en-', `en-${'x'.repeat(40)}`, 3, null].filter(isLocaleTag)).toEqual([])
  })
})

describe('localeName', () => {
  it('names a locale in its own language', () => {
    expect(localeName('en')).toBe('English')
    expect(localeName('de')).toBe('Deutsch')
  })

  it('starts the name with a capital, as it stands alone in a list', () => {
    expect(localeName('fr')).toBe('Français')
  })
})

describe('ogLocale', () => {
  it("writes a page's locale as Open Graph spells it, keeping Folio's English as en_US", () => {
    expect(ogLocale('en')).toBe('en_US')
    expect(ogLocale('en-XA')).toBe('en_XA')
    expect(ogLocale('pt-BR')).toBe('pt_BR')
  })
})
