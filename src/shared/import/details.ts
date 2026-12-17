import { decodeEntities } from '../content/html-text.ts'
import { DESCRIPTION_MAX } from './limits.ts'

export interface BookDetails {
  description: string | null
  isbn: string | null
  publisher: string | null
  publishedYear: number | null
  /** The series' name, as the reader or the book's metadata gives it. */
  series: string | null
  /** The book's number in its series, which may be fractional; null without a series. */
  seriesNumber: number | null
}

export const NO_DETAILS: BookDetails = {
  description: null,
  isbn: null,
  publisher: null,
  publishedYear: null,
  series: null,
  seriesNumber: null,
}

/** The details an ISBN can fill in for a book that lacks them, in the order the book's page names them. */
export const FILLED_FIELDS = ['cover', 'description', 'year', 'publisher', 'series'] as const
export type FilledField = (typeof FILLED_FIELDS)[number]

/**
 * What a book lacks of the details an ISBN can fill in. The importer and the server both ask it, so the importer never
 * asks for a lookup of a book that lacks nothing.
 */
export function missingDetails(book: {
  hasCover: boolean
  description: string | null
  publishedYear: number | null
  publisher: string | null
  series: string | null
}): FilledField[] {
  const lacks: Record<FilledField, boolean> = {
    cover: !book.hasCover,
    description: book.description === null,
    year: book.publishedYear === null,
    publisher: book.publisher === null,
    series: book.series === null,
  }
  return FILLED_FIELDS.filter((field) => lacks[field])
}

/** A metadata field's text on one line, each run of whitespace one space, trimmed; null when nothing is left. */
export const oneLine = (text: string | null | undefined): string | null => text?.replace(/\s+/g, ' ').trim() || null

const range = (from: number, to: number) => `${String.fromCharCode(from)}-${String.fromCharCode(to)}`
/**
 * Control characters, bidi embeddings, overrides and isolates, and the noncharacters U+FFFE and U+FFFF, which XML
 * can't hold, but not tab or newline: callers handle those.
 */
export const CONTROL = new RegExp(
  `[${range(0, 0x08)}${range(0x0b, 0x1f)}${range(0x7f, 0x9f)}${range(0x202a, 0x202e)}${range(0x2066, 0x2069)}${range(0xfffe, 0xffff)}]`,
  'g',
)
const TAG = /<\/?[a-z][a-z0-9]*(?:\s[^>]*)?\/?>/gi
const BLOCK_TAG = /<\/?(?:p|div|h[1-6]|li|ul|ol|blockquote|section|article|tr|table|dl|dt|dd|hr)\b[^>]*>/gi

function plainText(value: string): string {
  let text = value.normalize('NFC').replace(/\r\n?/g, '\n')
  if (/&lt;\/?[a-z][a-z0-9]*(?:\s|&gt;|\/)/i.test(text)) text = decodeEntities(text)
  if (TAG.test(text)) {
    TAG.lastIndex = 0
    text = text
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/\n(?![ \t]*\n)(?<!\n[ \t]*\n)/g, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(BLOCK_TAG, '\n\n')
      .replace(TAG, '')
  }
  return decodeEntities(text)
    .replace(/!\[([^\][]*)\]\([^)]*\)/g, '')
    .replace(/\[([^\][]+)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\][]+)\]\[[^\]]*\]/g, '$1')
    .replace(/^[ \t]*\[[^\]]+\]:[ \t]*\S+.*$/gm, '')
    .replace(CONTROL, '')
}

function cut(text: string, max: number): string {
  if (text.length <= max) return text
  const head = text.slice(0, max - 1)
  const space = head.search(/\s\S*$/)
  return `${(space > 0 ? head.slice(0, space) : head).trimEnd()}…`
}

/**
 * The most of a description that is read: more than any has with its markup, and little enough that text made to be slow
 * to read, such as a run of brackets a site sends, costs moments.
 */
const READ_MAX = 4 * DESCRIPTION_MAX

export function cleanDescription(value: string | null | undefined, { cap = true } = {}): string | null {
  if (!value) return null
  const text = plainText(value.slice(0, READ_MAX))
    .split(/\n[ \t]*\n/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n')
  if (!text) return null
  return cap ? cut(text, DESCRIPTION_MAX) : text
}

export function yearFrom(value: string | null | undefined, now = new Date()): number | null {
  if (!value) return null
  const latest = now.getUTCFullYear() + 1
  for (const match of value.matchAll(/(?<!\d)\d{4}(?!\d)/g)) {
    const year = Number(match[0])
    if (year >= 1 && year <= latest) return year
  }
  return null
}

export const paragraphs = (description: string): string[] =>
  description
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
