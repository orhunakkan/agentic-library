import { citation } from './citation.ts'
import { inReadingOrder } from './group.ts'
import { citingOf, type ExportAllBook, type ExportOptions, inTitleOrder } from './markdown.ts'

const COLUMNS = [
  'book_title',
  'author',
  'chapter',
  'location',
  'text',
  'note',
  'tags',
  'color',
  'created_at',
  'updated_at',
  'url',
  'book',
] as const

/** A spreadsheet runs a cell that starts with one of these as a formula (OWASP's CSV injection list). */
const FORMULA_START = /^[=+\-@\t\r]/

/** One field, quoted with its quotes doubled, and an apostrophe first if a spreadsheet would run it. */
function field(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value
  return `"${safe.replaceAll('"', '""')}"`
}

const row = (values: readonly string[]) => `${values.map(field).join(',')}\r\n`

/**
 * Every highlight of `books` as RFC 4180 CSV for a spreadsheet: a byte order mark so Excel reads accents, a header
 * row, every field quoted and CRLF line ends. Books are in title order and highlights in reading order.
 */
export function toCsv(books: readonly ExportAllBook[], { origin, cite = null }: ExportOptions): string {
  const header = cite ? [...COLUMNS, 'citation'] : [...COLUMNS]
  const lines = [row(header)]
  for (const book of inTitleOrder(books)) {
    const citing = citingOf(book, cite)
    for (const highlight of inReadingOrder(book.highlights)) {
      const values = [
        book.title,
        book.author,
        highlight.place?.chapterTitle ?? '',
        highlight.place?.label ?? '',
        highlight.text,
        highlight.note ?? '',
        highlight.tags.join(' '),
        highlight.color,
        highlight.createdAt,
        highlight.updatedAt,
        highlight.place ? `${origin}${highlight.place.href}` : '',
        book.slug,
      ]
      if (cite) values.push(citing ? citation(citing.style, citing.source, highlight.place).text : '')
      lines.push(row(values))
    }
  }
  return `\uFEFF${lines.join('')}`
}
