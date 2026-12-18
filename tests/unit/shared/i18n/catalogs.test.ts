import { readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  CATALOG_LOCALES,
  knownLocale,
  loadMessages,
  offlinePage,
  pageI18n,
  readerLocales,
} from '~/shared/i18n/catalogs'

describe('CATALOG_LOCALES', () => {
  it('lists every locale with a catalogue in src/locales/, English first', () => {
    const folders = readdirSync('src/locales', { withFileTypes: true }).filter((entry) => entry.isDirectory())
    expect([...CATALOG_LOCALES].sort()).toEqual(folders.map((folder) => folder.name).sort())
    expect(CATALOG_LOCALES[0]).toBe('en')
  })
})

describe('readerLocales', () => {
  it('leaves the pseudo-locale out unless it is allowed', () => {
    expect(readerLocales({ pseudo: false })).not.toContain('en-XA')
    expect(readerLocales({ pseudo: true })).toContain('en-XA')
  })

  it('lists a catalogue only once its language is offered', () => {
    expect(readerLocales({ pseudo: false }, ['en', 'en-XA', 'fr'])).toEqual(['en'])
    expect(readerLocales({ pseudo: true }, ['en', 'en-XA', 'fr'])).toEqual(['en', 'en-XA'])
    expect(readerLocales({ pseudo: false }, ['en', 'en-XA', 'fr'], ['en', 'fr'])).toEqual(['en', 'fr'])
  })
})

describe('knownLocale', () => {
  it('keeps a locale with a catalogue, and answers English for anything else', () => {
    expect(knownLocale('en-XA')).toBe('en-XA')
    expect(knownLocale('fr')).toBe('en')
    expect(knownLocale(undefined)).toBe('en')
  })
})

describe('loadMessages', () => {
  it('loads English for a locale with no catalogue', async () => {
    expect(await loadMessages('fr')).toEqual(await loadMessages('en'))
  })

  it('fetches a catalogue once, however often it is asked for', async () => {
    expect(await loadMessages('en-XA')).toBe(await loadMessages('en-XA'))
  })
})

describe('pageI18n', () => {
  it("is active in the page's locale, with that locale's loaded messages", async () => {
    const messages = await loadMessages('en-XA')
    const i18n = pageI18n({ locale: 'en-XA' })
    expect(i18n.locale).toBe('en-XA')
    expect(i18n.messages).toEqual(messages)
  })

  it('makes one instance per locale, kept for every page in it', async () => {
    await loadMessages('en')
    await loadMessages('en-XA')
    expect(pageI18n({ locale: 'en' })).toBe(pageI18n({ locale: 'en' }))
    expect(pageI18n({ locale: 'en-XA' })).not.toBe(pageI18n({ locale: 'en' }))
  })

  it('answers English for a context without a locale, as when the root route failed', async () => {
    const english = await loadMessages('en')
    const i18n = pageI18n({})
    expect(i18n.locale).toBe('en')
    expect(i18n.messages).toEqual(english)
  })
})

describe('offlinePage', () => {
  it('loads the catalogue of the language asked for when it can, and answers that locale', async () => {
    expect(await offlinePage('en-XA')).toBe('en-XA')
    expect(pageI18n({ locale: 'en-XA' }).messages).toEqual(await loadMessages('en-XA'))
    expect(await offlinePage('fr')).toBe('en')
  })

  it("keeps the last page's language when the catalogue can't be fetched", async () => {
    await loadMessages('en-XA')
    pageI18n({ locale: 'en-XA' })
    const unreachable = () => Promise.reject(new TypeError('Failed to fetch'))
    expect(await offlinePage('en', unreachable)).toBe('en-XA')
  })
})
