import { readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  CATALOG_LOCALES,
  knownLocale,
  loadMessages,
  loadPageMessages,
  makeI18n,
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
})

describe('knownLocale', () => {
  it('keeps a locale with a catalogue, and answers English for anything else', () => {
    expect(knownLocale('en-XA')).toBe('en-XA')
    expect(knownLocale('fr')).toBe('en')
    expect(knownLocale(undefined)).toBe('en')
  })
})

describe('loadMessages, loadPageMessages and makeI18n', () => {
  it("make an i18n instance that's active in the locale it was given, with its messages", async () => {
    const i18n = makeI18n('en-XA', await loadPageMessages('en-XA'))
    expect(i18n.locale).toBe('en-XA')
    expect(i18n.messages).toEqual(await loadMessages('en-XA'))
  })

  it('read text that is not compiled messages as none, keeping the messages that are', () => {
    expect(makeI18n('en', 'not json').messages).toEqual({})
    expect(makeI18n('en', '["a"]').messages).toEqual({})
    expect(makeI18n('en', '{"a":"A","b":["B",["name"]],"c":3,"d":null}').messages).toEqual({
      a: 'A',
      b: ['B', ['name']],
    })
  })

  it('load English for a locale with no catalogue', async () => {
    expect(await loadMessages('fr')).toEqual(await loadMessages('en'))
  })
})

describe('pageI18n', () => {
  it("makes the i18n instance for a page's context once, and again when the locale changes", async () => {
    const english = { locale: 'en', messages: await loadPageMessages('en') }
    const first = pageI18n(english)
    expect(first.locale).toBe('en')
    expect(pageI18n({ ...english })).toBe(first)
    const pseudo = pageI18n({ locale: 'en-XA', messages: await loadPageMessages('en-XA') })
    expect(pseudo.locale).toBe('en-XA')
    expect(pseudo).not.toBe(first)
  })

  it('answers English with no messages for a context without them, as when the root route failed', () => {
    const i18n = pageI18n({})
    expect(i18n.locale).toBe('en')
    expect(i18n.messages).toEqual({})
  })
})

describe('offlinePage', () => {
  it("loads the catalogue of the page's language when it can", async () => {
    expect(await offlinePage('en-XA')).toEqual({ locale: 'en-XA', messages: await loadPageMessages('en-XA') })
    expect((await offlinePage('fr')).locale).toBe('en')
  })

  it("keeps the last page's language and messages when the catalogue can't be fetched", async () => {
    const shown = { locale: 'en-XA', messages: await loadPageMessages('en-XA') }
    pageI18n(shown)
    const unreachable = () => Promise.reject(new TypeError('Failed to fetch'))
    expect(await offlinePage('en-XA', unreachable)).toEqual(shown)
  })
})
