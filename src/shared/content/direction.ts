import { isObject } from '../lib/json-shape.ts'

/**
 * Which way a book's lines run. The server and the browser must agree, or a page would change direction while it
 * hydrates, so this is a fixed list rather than `Intl.Locale.getTextInfo()`, which Firefox lacks.
 */
export type TextDirection = 'ltr' | 'rtl'

export const isTextDirection = (value: unknown): value is TextDirection => value === 'ltr' || value === 'rtl'

export const textDirectionOrNull = (value: unknown): TextDirection | null => (isTextDirection(value) ? value : null)

const RTL_LANGUAGES = new Set([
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

const RTL_SCRIPTS = new Set(['arab', 'hebr', 'syrc', 'thaa', 'nkoo', 'adlm', 'rohg'])

/** The languages whose vertical lines follow one another from right to left, as the reader sets vertical text. */
const VERTICAL_RL_LANGUAGES = new Set(['ja', 'zh', 'yue', 'ko'])
/**
 * The languages whose books turn right to left because they are set vertically, not because their lines run so.
 * Mongolian's vertical lines follow one another from left to right.
 */
const VERTICAL_LANGUAGES = new Set([...VERTICAL_RL_LANGUAGES, 'mn'])

const primaryLanguage = (tag: string) => tag.split('-')[0]?.toLowerCase() ?? ''

/** The direction a BCP 47 tag's script runs in: its script subtag decides when it has one, then its language. */
export function languageDirection(tag: string): TextDirection {
  const [language = '', ...subtags] = tag.toLowerCase().split('-')
  /** A one-letter singleton starts an extension or private use (en-x-arab), where no script subtag can be. */
  const singleton = subtags.findIndex((s) => s.length === 1)
  const script = (singleton === -1 ? subtags : subtags.slice(0, singleton)).find((s) => /^[a-z]{4}$/.test(s))
  if (script) return RTL_SCRIPTS.has(script) ? 'rtl' : 'ltr'
  return RTL_LANGUAGES.has(language) ? 'rtl' : 'ltr'
}

const RTL_LETTER =
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}\p{Script=Hanifi_Rohingya}]/u
const LETTER = /\p{L}/gu
const MIN_LETTERS = 50
const MIN_SHARE = 0.6

/**
 * 'rtl' or 'ltr' when at least 50 of the sample's letters are seen and 60% or more are in one direction's scripts;
 * else null.
 */
export function scriptDirection(sample: string): TextDirection | null {
  const letters = sample.match(LETTER) ?? []
  if (letters.length < MIN_LETTERS) return null
  const rtl = letters.filter((letter) => RTL_LETTER.test(letter)).length
  if (rtl >= letters.length * MIN_SHARE) return 'rtl'
  if (letters.length - rtl >= letters.length * MIN_SHARE) return 'ltr'
  return null
}

/** A book's direction: the one chosen for it, or its language's. */
export function bookDirection(language: string, chosen: TextDirection | null | undefined): TextDirection {
  return isTextDirection(chosen) ? chosen : languageDirection(language)
}

/** Whether a language's books turn right to left because their lines are vertical, as Japanese ones do. */
export const turnsForVerticalLines = (language: string): boolean => VERTICAL_LANGUAGES.has(primaryLanguage(language))

/**
 * Whether a book is set in vertical lines that follow one another from right to left: the reader chose that on its
 * page, or chose no direction, and its pages turn right to left in a language set so.
 */
export function isVertical(book: {
  language: string
  textDirection: TextDirection | null
  pageProgression: TextDirection | null
  vertical: boolean
}): boolean {
  if (book.vertical) return true
  return (
    book.textDirection === null &&
    book.pageProgression === 'rtl' &&
    VERTICAL_RL_LANGUAGES.has(primaryLanguage(book.language))
  )
}

const SAMPLE_LENGTH = 5_000

/** The text of a chapter's runs, as nested in its blocks, leaving out code, which reads left to right in any book. */
function runTexts(value: unknown, into: string[]): void {
  if (Array.isArray(value)) {
    for (const item of value) runTexts(item, into)
    return
  }
  if (!isObject(value) || value.type === 'code' || value.style === 'code') return
  if (typeof value.text === 'string') into.push(value.text)
  for (const key of ['runs', 'paragraphs', 'items', 'lists', 'head', 'body', 'caption'])
    if (key in value) runTexts(value[key], into)
}

/** The chapter titles and the text of the first chapters, up to 5,000 characters. */
function directionSample(chapters: readonly { title: string; blocks: readonly unknown[] }[]): string {
  const texts = chapters.map((c) => c.title)
  for (const chapter of chapters) {
    runTexts(chapter.blocks, texts)
    if (texts.join(' ').length >= SAMPLE_LENGTH) break
  }
  return texts.join(' ').slice(0, SAMPLE_LENGTH)
}

/**
 * The direction an import found, when it differs from the language's: the script of the book's text decides, and
 * when that says nothing, the EPUB's page progression. A right-to-left progression doesn't count for a language set
 * vertically. Null means the book follows its language.
 */
export function importDirection(book: {
  language: string
  chapters: readonly { title: string; blocks: readonly unknown[] }[]
  pageProgression?: TextDirection | null
}): TextDirection | null {
  const progression =
    book.pageProgression === 'rtl' && turnsForVerticalLines(book.language) ? null : (book.pageProgression ?? null)
  const evidence = scriptDirection(directionSample(book.chapters)) ?? progression
  return evidence && evidence !== languageDirection(book.language) ? evidence : null
}
