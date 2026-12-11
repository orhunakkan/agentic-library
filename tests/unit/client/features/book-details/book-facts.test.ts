import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import { factLabel, factValue, fileSizeMessage, lengthMessage } from '~/client/features/book-details/book-facts'
import type { PrivateBookFact } from '~/shared/content/private-book'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const say = (message: MessageDescriptor | string) => (typeof message === 'string' ? message : english._(message))

const FACTS: PrivateBookFact[] = [
  { key: 'audiobook', label: 'Audiobook', value: '11 h 32 min', ms: 41_520_000 },
  { key: 'chapters', label: 'Chapters', value: '2' },
  { key: 'files', label: 'File', value: 'M4B · 482 MB', files: { type: 'mp4', count: 1, bytes: 482 * 1024 * 1024 } },
  {
    key: 'files',
    label: 'Files',
    value: '38 MP3 files · 4.5 MB',
    files: { type: 'mp3', count: 38, bytes: 4.5 * 1024 * 1024 },
  },
  { key: 'series', label: 'Series', value: 'The Expanse, book 1.5', series: { name: 'The Expanse', number: 1.5 } },
  { key: 'series', label: 'Series', value: 'The Expanse', series: { name: 'The Expanse', number: null } },
  { key: 'isbn', label: 'ISBN', value: '9780141439518' },
  { key: 'pictures', label: 'Pictures', value: '4' },
  { key: 'publisher', label: 'Publisher', value: 'Penguin' },
  { key: 'published', label: 'Published', value: '1813' },
  { key: 'saved', label: 'Saved', value: '2026-11-05T10:00:00.000Z', format: 'date' },
  { key: 'imported', label: 'Imported', value: '2026-11-05T10:00:00.000Z', format: 'date' },
  { key: 'language', label: 'Language', value: 'en', format: 'language' },
]

describe('a private book’s facts', () => {
  it('names and writes each one as the server does in English', () => {
    for (const fact of FACTS) {
      expect(say(factLabel(fact))).toBe(fact.label)
      if (!fact.format) expect(say(factValue(fact, 'en-GB', (m) => english._(m)))).toBe(fact.value)
    }
  })

  it('shows a fact saved before facts had keys as it was saved', () => {
    const old: PrivateBookFact = { label: 'Audiobook', value: '1 h' }
    expect(factLabel(old)).toBe('Audiobook')
    expect(factValue(old, 'en-GB', (m) => english._(m))).toBe('1 h')
  })

  it('writes lengths and sizes', () => {
    expect([30_000, 2_700_000, 3_600_000, 41_520_000].map((ms) => english._(lengthMessage(ms)))).toEqual([
      '30 s',
      '45 min',
      '1 h',
      '11 h 32 min',
    ])
    expect([4096, 4.5 * 1024 * 1024, 30 * 1024 * 1024].map((b) => english._(fileSizeMessage(b, 'en-GB')))).toEqual([
      '4 KB',
      '4.5 MB',
      '30 MB',
    ])
    expect(english._(fileSizeMessage(4.5 * 1024 * 1024, 'de'))).toBe('4,5 MB')
  })

  it('leaves no English in the pseudo-locale but the data', () => {
    const pseudo = testI18n('en-XA')
    const texts = FACTS.flatMap((fact) => [
      factLabel(fact),
      ...(fact.format || fact.key === 'isbn' || fact.key === 'publisher' || fact.series?.number === null
        ? []
        : [factValue(fact, 'en-XA', (m) => pseudo._(m))]),
    ]).map((m) => (typeof m === 'string' ? m : pseudo._(m)))
    expect(untranslatedWords(texts, ['The', 'Expanse'])).toEqual([])
  })
})
