import { describe, expect, it } from 'vitest'
import {
  bookDirection,
  importDirection,
  isVertical,
  languageDirection,
  scriptDirection,
} from '~/shared/content/direction'
import type { BookBlock, DraftChapter } from '~/shared/import/blocks'

const ARABIC = 'هذا نص عربي طويل بما يكفي ليقرأ اتجاهه من حروفه وحدها دون أي وسم للغة الكتاب في الملف'
const HEBREW = 'זהו טקסט עברי ארוך מספיק כדי לקרוא את כיוונו מן האותיות בלבד בלי שום תג שפה בקובץ הספר'
const ENGLISH = 'This is English text long enough to read its direction from its letters alone without any tag'

describe('languageDirection', () => {
  it('reads each right-to-left language as rtl', () => {
    for (const tag of [
      'ar',
      'arc',
      'azb',
      'ckb',
      'dv',
      'fa',
      'he',
      'iw',
      'ks',
      'lrc',
      'mzn',
      'nqo',
      'pnb',
      'ps',
      'sd',
      'syr',
      'ug',
      'ur',
      'yi',
    ])
      expect(languageDirection(tag), tag).toBe('rtl')
  })

  it('reads other languages, and tags it does not know, as ltr', () => {
    for (const tag of ['en', 'en-GB', 'tr', 'ja', 'zh-Hant', 'xx', 'qaa', ''])
      expect(languageDirection(tag), tag).toBe('ltr')
  })

  it('ignores a region subtag and the case of the tag', () => {
    expect(languageDirection('ar-EG')).toBe('rtl')
    expect(languageDirection('FA-ir')).toBe('rtl')
    expect(languageDirection('he-IL')).toBe('rtl')
  })

  it('reads no script from a private-use or extension subtag', () => {
    expect(languageDirection('en-x-arab')).toBe('ltr')
    expect(languageDirection('en-u-nu-arab')).toBe('ltr')
    expect(languageDirection('ar-x-latn')).toBe('rtl')
  })

  it('lets a script subtag decide, both ways', () => {
    expect(languageDirection('pa-Arab')).toBe('rtl')
    expect(languageDirection('pa-Guru')).toBe('ltr')
    expect(languageDirection('ku-Latn')).toBe('ltr')
    expect(languageDirection('ku-Arab')).toBe('rtl')
    expect(languageDirection('az-arab-IR')).toBe('rtl')
    expect(languageDirection('ur-Latn')).toBe('ltr')
    for (const script of ['Hebr', 'Syrc', 'Thaa', 'Nkoo', 'Adlm', 'Rohg'])
      expect(languageDirection(`xx-${script}`), script).toBe('rtl')
  })
})

describe('scriptDirection', () => {
  it('reads Arabic and Hebrew text as rtl', () => {
    expect(scriptDirection(ARABIC)).toBe('rtl')
    expect(scriptDirection(HEBREW)).toBe('rtl')
  })

  it('reads English text as ltr', () => {
    expect(scriptDirection(ENGLISH)).toBe('ltr')
  })

  it('reads the other right-to-left scripts', () => {
    const thaana = 'ދިވެހި'.repeat(20)
    const syriac = 'ܠܫܢܐ'.repeat(20)
    const nko = 'ߒߞߏ'.repeat(20)
    const adlam = '𞤀𞤁𞤂'.repeat(20)
    for (const sample of [thaana, syriac, nko, adlam]) expect(scriptDirection(sample)).toBe('rtl')
  })

  it('gives null when neither direction has 60% of the letters', () => {
    expect(scriptDirection(`${ARABIC} ${ENGLISH}`)).toBeNull()
  })

  it('takes a mostly right-to-left text with some English in it', () => {
    expect(scriptDirection(`${ARABIC} ${ARABIC} Folio`)).toBe('rtl')
  })

  it('gives null below 50 letters, and counts letters only', () => {
    expect(scriptDirection('مرحبا بالعالم')).toBeNull()
    expect(scriptDirection(`${'1234567890 '.repeat(20)}مرحبا`)).toBeNull()
    expect(scriptDirection('')).toBeNull()
  })
})

describe('bookDirection', () => {
  it('takes the chosen direction over the language', () => {
    expect(bookDirection('en', 'rtl')).toBe('rtl')
    expect(bookDirection('ar', 'ltr')).toBe('ltr')
  })

  it('follows the language when the choice is neither ltr nor rtl, as an old or altered copy might hold', () => {
    expect(bookDirection('ar', 'sideways' as never)).toBe('rtl')
    expect(bookDirection('en', '' as never)).toBe('ltr')
  })

  it('follows the language with no choice', () => {
    expect(bookDirection('ar', null)).toBe('rtl')
    expect(bookDirection('en', undefined)).toBe('ltr')
  })
})

describe('isVertical', () => {
  const book = { language: 'ja', textDirection: null, pageProgression: 'rtl' as const, vertical: false }

  it('holds for a Japanese, Chinese, Cantonese or Korean book whose pages turn right to left', () => {
    for (const language of ['ja', 'ja-JP', 'JA', 'zh', 'zh-Hant', 'zh-TW', 'yue', 'ko'])
      expect(isVertical({ ...book, language }), language).toBe(true)
  })

  it('never holds by progression for another language, nor for Mongolian, whose lines run left to right', () => {
    for (const language of ['ar', 'he', 'en', 'mn', 'mn-Mong'])
      expect(isVertical({ ...book, language }), language).toBe(false)
  })

  it('doesn’t hold when the file gave no progression, or left to right', () => {
    expect(isVertical({ ...book, pageProgression: null })).toBe(false)
    expect(isVertical({ ...book, pageProgression: 'ltr' })).toBe(false)
  })

  it('gives way to a direction the reader chose', () => {
    expect(isVertical({ ...book, textDirection: 'ltr' })).toBe(false)
    expect(isVertical({ ...book, textDirection: 'rtl' })).toBe(false)
  })

  it('holds for any book the reader set vertically', () => {
    expect(isVertical({ language: 'ja', textDirection: null, pageProgression: null, vertical: true })).toBe(true)
    expect(isVertical({ language: 'en', textDirection: null, pageProgression: 'ltr', vertical: true })).toBe(true)
  })
})

describe('importDirection', () => {
  const paragraph = (text: string): BookBlock => ({ type: 'paragraph', runs: [{ text }] })
  const chapter = (text: string, title = 'One'): DraftChapter => ({ title, blocks: [paragraph(text)] })

  it('gives null when the text agrees with the language', () => {
    expect(importDirection({ language: 'ar', chapters: [chapter(ARABIC)] })).toBeNull()
    expect(importDirection({ language: 'en', chapters: [chapter(ENGLISH)] })).toBeNull()
  })

  it('takes the script when it differs from the language', () => {
    expect(importDirection({ language: 'en', chapters: [chapter(HEBREW)] })).toBe('rtl')
    expect(importDirection({ language: 'he', chapters: [chapter(ENGLISH)] })).toBe('ltr')
  })

  it('reads chapter titles, lists, quotes and tables, but not code', () => {
    const blocks: BookBlock[] = [
      { type: 'list', ordered: false, items: [{ runs: [{ text: HEBREW }] }] },
      { type: 'blockquote', paragraphs: [[{ text: HEBREW }]] },
      { type: 'table', head: [], body: [[[{ text: HEBREW }]]] },
      { type: 'code', text: ENGLISH.repeat(20) },
      { type: 'paragraph', runs: [{ text: ENGLISH.repeat(5), style: 'code' }] },
    ]
    expect(importDirection({ language: 'en', chapters: [{ title: HEBREW, blocks }] })).toBe('rtl')
  })

  it('samples only the first 5,000 characters', () => {
    const chapters = [chapter(ENGLISH.repeat(60)), chapter(HEBREW.repeat(60))]
    expect(importDirection({ language: 'he', chapters })).toBe('ltr')
  })

  it('falls back to the EPUB’s page progression when the text says nothing', () => {
    const short = [chapter('Hi')]
    expect(importDirection({ language: 'en', chapters: short, pageProgression: 'rtl' })).toBe('rtl')
    expect(importDirection({ language: 'ar', chapters: short, pageProgression: 'ltr' })).toBe('ltr')
    expect(importDirection({ language: 'ar', chapters: short, pageProgression: 'rtl' })).toBeNull()
    expect(importDirection({ language: 'en', chapters: short, pageProgression: null })).toBeNull()
  })

  it('lets the text win over the page progression', () => {
    expect(importDirection({ language: 'en', chapters: [chapter(ENGLISH)], pageProgression: 'rtl' })).toBeNull()
  })

  it('ignores an rtl progression in vertical-text languages', () => {
    for (const language of ['ja', 'zh', 'zh-Hant', 'yue', 'ko', 'mn'])
      expect(importDirection({ language, chapters: [chapter('短い')], pageProgression: 'rtl' }), language).toBeNull()
  })
})
