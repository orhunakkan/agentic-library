import type { ApiHighlight } from '../api/v1.ts'
import { type CitationStyle, citation } from './citation.ts'
import { type HighlightView, inReadingOrder } from './group.ts'
import { citingOf, type ExportAllBook, type ExportOptions, inTitleOrder } from './markdown.ts'

/** A highlight's own fields, as `GET /api/v1/highlights` names them, so the file and the API can't drift. */
export type HighlightFields = Omit<ApiHighlight, 'book' | 'bookTitle'>

export function highlightFields(view: HighlightView, origin: string): HighlightFields {
  return {
    id: view.id,
    text: view.text,
    note: view.note,
    tags: view.tags,
    color: view.color,
    style: view.style,
    chapterTitle: view.place?.chapterTitle ?? null,
    label: view.place?.label ?? null,
    url: view.place ? `${origin}${view.place.href}` : null,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
  }
}

export interface HighlightsExport {
  format: 'folio-highlights'
  version: 1
  exportedAt: string
  citationStyle: CitationStyle | null
  books: {
    book: string
    title: string
    author: string
    removed: boolean
    highlights: (HighlightFields & { citation: string | null })[]
  }[]
}

/** Every highlight of `books` as one JSON file, two-space indented. */
export function toJson(books: readonly ExportAllBook[], { origin, now, cite = null }: ExportOptions): string {
  const file: HighlightsExport = {
    format: 'folio-highlights',
    version: 1,
    exportedAt: now.toISOString(),
    citationStyle: cite,
    books: inTitleOrder(books).map((book) => {
      const citing = citingOf(book, cite)
      return {
        book: book.slug,
        title: book.title,
        author: book.author,
        removed: book.removed,
        highlights: inReadingOrder(book.highlights).map((view) => ({
          ...highlightFields(view, origin),
          citation: citing && citation(citing.style, citing.source, view.place).text,
        })),
      }
    }),
  }
  return `${JSON.stringify(file, null, 2)}\n`
}
