import { isTextDirection, type TextDirection } from '../content/direction.ts'
import { codePointCount } from '../lib/code-point-count.ts'
import { isInt, isObject } from '../lib/json-shape.ts'
import { isRunLang, type RunLang } from '../run-code/langs.ts'
import { type BookDetails, CONTROL, cleanDescription } from './details.ts'
import type { ImageInfo } from './image.ts'
import { normalizeIsbn } from './isbn.ts'
import {
  DESCRIPTION_MAX,
  MAX_BOOK_IMAGE_BYTES,
  MAX_BOOK_IMAGES,
  MAX_CHAPTER_BLOCKS,
  MAX_CHAPTERS,
  MAX_IMAGE_BYTES,
  PUBLISHER_MAX,
} from './limits.ts'
import { checkMath, MATH_TEXT_MAX, type MathChild } from './math.ts'
import { cleanSeriesName, parseSeriesNumber, SERIES_MAX } from './series.ts'

export type InlineStyle = 'em' | 'strong' | 'code' | 'sup' | 'sub'
export const INLINE_STYLES: readonly InlineStyle[] = ['em', 'strong', 'code', 'sup', 'sub']

/**
 * A run of text. In a draft, `link` names another file of the book, by its path in the source. Saving turns it into
 * `chapter`, the 1-based place of the chapter that file starts in, which is what the server takes and renders. `ruby`
 * is the reading shown over the text, such as a Japanese word's furigana. It is no part of the text, and code has none.
 */
export type TextRun = { text: string; style?: InlineStyle; link?: string; chapter?: number; ruby?: string }

/**
 * A note the book attaches to a place in its text: `note` is the marker the book shows, such as `1` or `*`, and `body`
 * the note's paragraphs. A note's body never holds another note.
 */
export interface NoteRun {
  note: string
  body: Run[][]
}

/**
 * A formula. `alt` is the book's own `alttext`, and `tex` the TeX a Markdown book wrote it in, which Ask is given.
 */
export interface MathRun {
  math: MathChild[]
  display?: true
  alt?: string
  tex?: string
}

export type Run = TextRun | { br: true } | NoteRun | MathRun

export interface ListBlock {
  type: 'list'
  ordered: boolean
  items: ListItem[]
}

export interface ListItem {
  runs: Run[]
  lists?: ListBlock[]
}

export type BookBlock =
  | { type: 'heading'; level: 3 | 4; runs: Run[] }
  | { type: 'paragraph'; runs: Run[] }
  | { type: 'blockquote'; paragraphs: Run[][] }
  | ListBlock
  | { type: 'table'; head: Run[][][]; body: Run[][][] }
  | { type: 'code'; text: string; lang?: RunLang }
  | ImageBlock

export interface ImageBlock {
  type: 'image'
  image: number
  alt: string
  caption?: Run[]
}

export interface DraftChapter {
  title: string
  blocks: BookBlock[]
  /** The source files that start in this chapter, so a link to one of them leads here. */
  anchors?: string[]
}

export interface SourceCover {
  bytes: Uint8Array
  info: ImageInfo
  from: 'epub' | 'zip' | 'pdf' | 'audio' | 'fb2' | 'mobi'
}

export interface BookMetadata {
  title: string
  author: string
  language: string
  details: BookDetails
  cover: SourceCover | null
}

export type PictureType = ImageInfo['type'] | 'image/svg+xml'

export type SourceProblem = 'remote' | 'missing' | 'unreadable' | 'large'

export type SourcePicture =
  | { key: string; bytes: Uint8Array; type: PictureType }
  | { key: string; problem: SourceProblem }

export interface DraftBook extends BookMetadata {
  chapters: DraftChapter[]
  pictures: SourcePicture[]
  /** Which way the file says its pages follow one another, as an EPUB's spine does; null when it doesn't say. */
  pageProgression?: TextDirection | null
  /** The direction the import found, when it isn't the language's (see importDirection); null to follow the language. */
  textDirection?: TextDirection | null
  /**
   * An EPUB's spine files, by path, in reading order; each chapter's `anchors` name those that start in it. KOReader
   * names a place by spine item, so this maps its places to chapters.
   */
  spine?: string[]
}

export const TITLE_MAX = 300
export const AUTHOR_MAX = 200
/** What the author is saved as when the file names none: the review's author field is required, so the reader must fill it. */
export const UNKNOWN_AUTHOR = 'Unknown author'
export const CHAPTER_TITLE_MAX = 300
export const ALT_MAX = 1000
export const CAPTION_MAX = 2000
const RUN_TEXT_MAX = 50_000
/** The longest reading a run can have over its text. */
export const RUBY_MAX = 100
const CODE_TEXT_MAX = 200_000
/** Furigana on every word makes two runs of each, and a chapter can be one paragraph. A request's size caps it sooner. */
const RUNS_MAX = 50_000
const ITEMS_MAX = 5_000
const PARAGRAPHS_MAX = 1_000
const ROWS_MAX = 2_000
const CELLS_MAX = 64
export const NOTE_MARK_MAX = 16
export const NOTE_PARAGRAPHS_MAX = 20
export const NOTE_TEXT_MAX = 10_000
export const LIST_DEPTH_MAX = 6
export const LANGUAGE_TAG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8}){0,4}$/

export class UploadError extends Error {
  name = 'UploadError'
  readonly code: 'invalid' | 'too-long' | 'empty'
  constructor(code: 'invalid' | 'too-long' | 'empty', detail: string) {
    super(detail)
    this.code = code
  }
}

const invalid = (detail: string) => new UploadError('invalid', detail)

export function cleanText(text: string, code = false): string {
  const normal = text.normalize('NFC')
  return code
    ? normal.replace(/\r\n?/g, '\n').replace(CONTROL, '')
    : normal.replace(/[\t\n\r]/g, ' ').replace(CONTROL, '')
}

function shape(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!isObject(value)) throw invalid('expected an object')
  for (const key of Object.keys(value))
    if (!required.includes(key) && !optional.includes(key)) throw invalid(`unknown field "${key}"`)
  for (const key of required) if (!(key in value)) throw invalid(`missing field "${key}"`)
  return value
}

function array(value: unknown, max: number, what: string): unknown[] {
  if (!Array.isArray(value)) throw invalid(`${what} must be a list`)
  if (value.length > max) throw new UploadError('too-long', `${what}: more than ${max}`)
  return value
}

function checkLength(text: string, max: number, what: string): string {
  if (text.length > max) throw new UploadError('too-long', `${what}: longer than ${max} characters`)
  return text
}

function checkText(value: unknown, max: number, what: string): string {
  if (typeof value !== 'string') throw invalid(`${what} must be text`)
  return checkLength(cleanText(value), max, what)
}

function checkMultilineText(value: unknown, max: number, what: string): string {
  if (typeof value !== 'string') throw invalid(`${what} must be text`)
  return checkLength(cleanText(value, true), max, what)
}

function checkTextRun(value: unknown): TextRun {
  const run = shape(value, ['text'], ['style', 'chapter', 'ruby'])
  const text = checkText(run.text, RUN_TEXT_MAX, 'text')
  const chapter = run.chapter
  if (chapter !== undefined && !isInt(chapter, 1, MAX_CHAPTERS))
    throw invalid(`chapter must be from 1 to ${MAX_CHAPTERS}`)
  const extras: Pick<TextRun, 'chapter' | 'ruby'> = {}
  if (chapter !== undefined) extras.chapter = chapter
  if (run.ruby !== undefined) {
    extras.ruby = checkText(run.ruby, RUBY_MAX, 'reading').trim()
    if (!extras.ruby) throw invalid('a reading needs text')
    if (run.style === 'code') throw invalid('code has no reading')
  }
  if (run.style === undefined) return { text, ...extras }
  const style = INLINE_STYLES.find((s) => s === run.style)
  if (!style) throw invalid(`unknown style "${String(run.style)}"`)
  return { text, style, ...extras }
}

function checkRun(value: unknown, inNote = false): Run {
  if (isObject(value) && 'br' in value) {
    const run = shape(value, ['br'])
    if (run.br !== true) throw invalid('br must be true')
    return { br: true }
  }
  if (isObject(value) && 'math' in value) return checkMathRun(value)
  if (isObject(value) && 'note' in value) {
    if (inNote) throw invalid('a note cannot hold another note')
    return checkNote(value)
  }
  return checkTextRun(value)
}

function checkMathRun(value: Record<string, unknown>): MathRun {
  const run = shape(value, ['math'], ['display', 'alt', 'tex'])
  const out: MathRun = { math: checkMath(run.math) }
  if (run.display !== undefined) {
    if (run.display !== true) throw invalid('display must be true')
    out.display = true
  }
  if (run.alt !== undefined) {
    const alt = checkAlt(run.alt)
    if (alt) out.alt = alt
  }
  if (run.tex !== undefined) out.tex = checkMultilineText(run.tex, MATH_TEXT_MAX, 'tex')
  return out
}

function checkNote(value: Record<string, unknown>): NoteRun {
  const run = shape(value, ['note', 'body'])
  const note = checkText(run.note, Number.POSITIVE_INFINITY, 'note marker').trim()
  if (!note) throw invalid('a note needs a marker')
  if (note.length > NOTE_MARK_MAX) throw new UploadError('too-long', `note marker: longer than ${NOTE_MARK_MAX}`)
  const body = array(run.body, NOTE_PARAGRAPHS_MAX, 'note paragraphs').map((paragraph) =>
    array(paragraph, RUNS_MAX, 'runs').map((r) => checkRun(r, true)),
  )
  if (!body.length) throw invalid('a note needs a paragraph')
  if (body.reduce((n, paragraph) => n + runsText(paragraph), 0) > NOTE_TEXT_MAX)
    throw new UploadError('too-long', `note: longer than ${NOTE_TEXT_MAX} characters`)
  return { note, body }
}

const checkRuns = (value: unknown): Run[] => array(value, RUNS_MAX, 'runs').map((run) => checkRun(run))

function checkList(value: unknown, depth: number): ListBlock {
  if (depth > LIST_DEPTH_MAX) throw new UploadError('too-long', `lists nested more than ${LIST_DEPTH_MAX} deep`)
  const list = shape(value, ['type', 'ordered', 'items'])
  if (list.type !== 'list') throw invalid('nested lists must have type "list"')
  if (typeof list.ordered !== 'boolean') throw invalid('ordered must be true or false')
  const items = array(list.items, ITEMS_MAX, 'list items').map((value): ListItem => {
    const item = shape(value, ['runs'], ['lists'])
    const runs = checkRuns(item.runs)
    if (item.lists === undefined) return { runs }
    return { runs, lists: array(item.lists, ITEMS_MAX, 'nested lists').map((l) => checkList(l, depth + 1)) }
  })
  return { type: 'list', ordered: list.ordered, items }
}

const checkRows = (value: unknown, what: string): Run[][][] =>
  array(value, ROWS_MAX, what).map((row) => array(row, CELLS_MAX, 'cells').map(checkRuns))

export function checkBlock(value: unknown): BookBlock {
  if (!isObject(value)) throw invalid('expected a block')
  switch (value.type) {
    case 'heading': {
      const block = shape(value, ['type', 'level', 'runs'])
      if (block.level !== 3 && block.level !== 4) throw invalid('heading level must be 3 or 4')
      return { type: 'heading', level: block.level, runs: checkRuns(block.runs) }
    }
    case 'paragraph':
      return { type: 'paragraph', runs: checkRuns(shape(value, ['type', 'runs']).runs) }
    case 'blockquote': {
      const block = shape(value, ['type', 'paragraphs'])
      return { type: 'blockquote', paragraphs: array(block.paragraphs, PARAGRAPHS_MAX, 'paragraphs').map(checkRuns) }
    }
    case 'list':
      return checkList(value, 1)
    case 'table': {
      const block = shape(value, ['type', 'head', 'body'])
      return { type: 'table', head: checkRows(block.head, 'header rows'), body: checkRows(block.body, 'rows') }
    }
    case 'code': {
      const block = shape(value, ['type', 'text'], ['lang'])
      const text = checkMultilineText(block.text, CODE_TEXT_MAX, 'code')
      if (block.lang === undefined) return { type: 'code', text }
      if (!isRunLang(block.lang)) throw invalid('unknown code language')
      return { type: 'code', text, lang: block.lang }
    }
    case 'image':
      return checkImage(value)
    default:
      throw invalid(`unknown block type "${String(value.type)}"`)
  }
}

export const cleanAlt = (text: string): string => cleanText(text).replace(/\s+/g, ' ').trim()

const runsText = (runs: readonly Run[]) => runs.reduce((n, r) => n + ('text' in r ? r.text.length : 0), 0)

/** A picture's or a formula's alt text, cleaned: refused when it isn't text or is longer than `ALT_MAX`. */
function checkAlt(value: unknown): string {
  if (typeof value !== 'string') throw invalid('alt must be text')
  const alt = cleanAlt(value)
  if (alt.length > ALT_MAX) throw new UploadError('too-long', `alt: longer than ${ALT_MAX} characters`)
  return alt
}

function checkImage(value: Record<string, unknown>): ImageBlock {
  const block = shape(value, ['type', 'image', 'alt'], ['caption'])
  const pictureNumber = block.image
  if (!isInt(pictureNumber, 0, MAX_BOOK_IMAGES))
    throw invalid(`image must be a picture number from 0 to ${MAX_BOOK_IMAGES}`)
  const alt = checkAlt(block.alt)
  const caption = block.caption === undefined ? [] : checkRuns(block.caption)
  if (runsText(caption) > CAPTION_MAX)
    throw new UploadError('too-long', `caption: longer than ${CAPTION_MAX} characters`)
  const shown = caption.some((r) => 'text' in r && r.text.trim())
  if (pictureNumber === 0 && !shown) throw invalid('a figure without a picture needs a caption')
  return shown ? { type: 'image', image: pictureNumber, alt, caption } : { type: 'image', image: pictureNumber, alt }
}

export function checkChapterUpload(value: unknown): DraftChapter {
  const chapter = shape(value, ['title', 'blocks'])
  const title = checkText(chapter.title, CHAPTER_TITLE_MAX, 'chapter title').trim()
  if (!title) throw invalid('the chapter needs a title')
  return { title, blocks: array(chapter.blocks, MAX_CHAPTER_BLOCKS, 'blocks').map(checkBlock) }
}

export interface BookUpload extends Omit<BookMetadata, 'cover'> {
  chapterCount: number
  images: { count: number; bytes: number }
  pageProgression: TextDirection | null
  textDirection: TextDirection | null
}

function checkDirection(value: unknown, what: string): TextDirection | null {
  if (optional(value)) return null
  if (!isTextDirection(value)) throw invalid(`${what} must be "ltr" or "rtl"`)
  return value
}

function checkImages(value: unknown): BookUpload['images'] {
  if (optional(value)) return { count: 0, bytes: 0 }
  const { count, bytes } = shape(value, ['count', 'bytes'])
  if (!isInt(count, 0, MAX_BOOK_IMAGES) || !isInt(bytes, 0, MAX_BOOK_IMAGE_BYTES))
    throw invalid(`images: at most ${MAX_BOOK_IMAGES} pictures and ${MAX_BOOK_IMAGE_BYTES} bytes`)
  if (bytes < count || bytes > count * MAX_IMAGE_BYTES) throw invalid('images: bytes do not fit the count')
  return { count, bytes }
}

const optional = (value: unknown) => value === undefined || value === null

function optionalText(value: unknown, what: string): string | null {
  if (optional(value)) return null
  if (typeof value !== 'string') throw invalid(`${what} must be text`)
  return value
}

function checkPublishedYear(value: unknown, now: Date): number | null {
  if (optional(value)) return null
  if (!isInt(value, 1, now.getUTCFullYear() + 1)) throw invalid('publishedYear must be a year from 1 to next year')
  return value
}

function checkSeriesNumber(value: unknown, series: string | null): number | null {
  if (optional(value)) return null
  const seriesNumber = typeof value === 'number' ? parseSeriesNumber(String(value)) : null
  if (seriesNumber === null) throw invalid('seriesNumber must be a number from 0 to 9999.99')
  if (!series) throw invalid('seriesNumber needs a series')
  return seriesNumber
}

export function checkDetails(book: Record<string, unknown>, now = new Date()): BookDetails {
  const description = cleanDescription(optionalText(book.description, 'description'), { cap: false })
  if (description && description.length > DESCRIPTION_MAX)
    throw invalid(`description: longer than ${DESCRIPTION_MAX} characters`)
  const isbnText = optionalText(book.isbn, 'isbn')?.trim()
  const isbn = isbnText ? normalizeIsbn(isbnText) : null
  if (isbnText && !isbn) throw invalid('isbn is not a valid ISBN')
  const publisherText = optionalText(book.publisher, 'publisher') ?? ''
  const publisher = cleanText(publisherText).replace(/\s+/g, ' ').trim() || null
  if (publisher && publisher.length > PUBLISHER_MAX) throw invalid(`publisher: longer than ${PUBLISHER_MAX} characters`)
  const publishedYear = checkPublishedYear(book.publishedYear, now)
  const series = cleanSeriesName(optionalText(book.series, 'series'))
  if (series && codePointCount(series) > SERIES_MAX) throw invalid(`series: longer than ${SERIES_MAX} characters`)
  const seriesNumber = checkSeriesNumber(book.seriesNumber, series)
  return { description, isbn, publisher, publishedYear, series, seriesNumber }
}

export function checkBookUpload(value: unknown, maxChapters: number): BookUpload {
  const book = shape(
    value,
    ['title', 'author', 'language', 'chapterCount'],
    [
      'description',
      'isbn',
      'publisher',
      'publishedYear',
      'series',
      'seriesNumber',
      'images',
      'pageProgression',
      'textDirection',
    ],
  )
  const title = checkText(book.title, TITLE_MAX, 'title').trim()
  const author = checkText(book.author, AUTHOR_MAX, 'author').trim()
  const language = checkText(book.language, 35, 'language').trim()
  if (!title) throw invalid('the book needs a title')
  if (!author) throw invalid('the book needs an author')
  if (!LANGUAGE_TAG.test(language)) throw invalid('language must be a BCP 47 tag such as "en" or "pt-BR"')
  const count = book.chapterCount
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1)
    throw invalid('chapterCount must be 1 or more')
  if (count > maxChapters) throw new UploadError('too-long', `more than ${maxChapters} chapters`)
  return {
    title,
    author,
    language,
    details: checkDetails(book),
    chapterCount: count,
    images: checkImages(book.images),
    pageProgression: checkDirection(book.pageProgression, 'pageProgression'),
    textDirection: checkDirection(book.textDirection, 'textDirection'),
  }
}
