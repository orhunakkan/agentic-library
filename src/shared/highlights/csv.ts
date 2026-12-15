import { csvFile, csvRow } from '../lib/csv.ts'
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
  'style',
  'created_at',
  'updated_at',
  'url',
  'book',
] as const

/**
 * Every highlight of `books` as RFC 4180 CSV for a spreadsheet: a byte order mark so Excel reads accents, a header
 * row, every field quoted and CRLF line ends. Books are in title order and highlights in reading order.
 */
export function toCsv(books: readonly ExportAllBook[], { origin, cite = null }: ExportOptions): string {
  const header = cite ? [...COLUMNS, 'citation'] : [...COLUMNS]
  const lines = [csvRow(header)]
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
        highlight.style,
        highlight.createdAt,
        highlight.updatedAt,
        highlight.place ? `${origin}${highlight.place.href}` : '',
        book.slug,
      ]
      if (cite) values.push(citing ? citation(citing.style, citing.source, highlight.place).text : '')
      lines.push(csvRow(values))
    }
  }
  return csvFile(lines)
}
