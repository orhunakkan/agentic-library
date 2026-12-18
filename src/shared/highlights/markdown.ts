import { hasPrivateSlugPrefix } from '../content/book-slug.ts'
import { slugify, titleFileBase } from '../import/slug.ts'
import { compareCodeUnits, naturalOrder } from '../lib/natural-order.ts'
import { SITE_NAME } from '../lib/site.ts'
import { type CitationSource, type CitationStyle, citation } from './citation.ts'
import { escapeInline } from './escape.ts'
import { groupByChapter, type HighlightView } from './group.ts'

export interface ExportOptions {
  origin: string
  now: Date
  /** The style of a citation line under each highlight; none when left out. */
  cite?: CitationStyle | null
}

function escapeLine(line: string): string {
  return line.replace(
    /^(\s*)(?:([#>*+-])|(\d+)([.)]))/,
    (_m, indent: string, marker?: string, n?: string, dot?: string) =>
      marker ? `${indent}\\${marker}` : `${indent}${n}\\${dot}`,
  )
}

const quote = (text: string) =>
  text
    .split('\n')
    .map((line) => (line ? `> ${escapeLine(escapeInline(line))}` : '>'))
    .join('\n')

export interface DateValue {
  date: Date
}

export type PropertyValue = string | number | DateValue | readonly string[]

const isoDate = (date: Date) => date.toISOString().slice(0, 10)

export function frontMatter(fields: readonly (readonly [string, PropertyValue])[]): string {
  const lines = ['---']
  for (const [key, value] of fields) {
    if (typeof value === 'string') lines.push(`${key}: ${JSON.stringify(value)}`)
    else if (typeof value === 'number') lines.push(`${key}: ${value}`)
    else if ('date' in value) lines.push(`${key}: ${isoDate(value.date)}`)
    else lines.push(`${key}:`, ...value.map((v) => `  - ${JSON.stringify(v)}`))
  }
  lines.push('---')
  return lines.join('\n')
}

const TAGS = [slugify(SITE_NAME), 'highlights']

/** How a book's highlights are cited: its style and source, or null for no citation line. */
export type Citing = { style: CitationStyle; source: CitationSource } | null

function highlightBlock(highlight: HighlightView, origin: string, citing: Citing): string {
  const parts = [quote(highlight.text)]
  if (highlight.note) parts.push(highlight.note)
  if (highlight.tags.length) parts.push(highlight.tags.map((tag) => `#${tag}`).join(' '))
  if (highlight.place) parts.push(`[${highlight.place.label}](${origin}${highlight.place.href})`)
  if (citing) parts.push(`Cite: ${citation(citing.style, citing.source, highlight.place).markdown}`)
  return parts.join('\n\n')
}

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

const notesIn = (highlights: readonly HighlightView[]) => highlights.filter((h) => h.note).length

function bookBody(highlights: readonly HighlightView[], origin: string, level: number, citing: Citing): string[] {
  const hashes = '#'.repeat(level)
  const { chapters, missing } = groupByChapter(highlights)
  const sections = [
    ...chapters.map((chapter) => ({
      heading: chapter.chapterTitle
        ? `${hashes} ${chapter.chapterIndex + 1}. ${escapeInline(chapter.chapterTitle)}`
        : `${hashes} Chapter ${chapter.chapterIndex + 1}`,
      items: chapter.highlights,
    })),
    ...(missing.length ? [{ heading: `${hashes} Passages no longer found`, items: missing }] : []),
  ]
  const out: string[] = []
  const total = sections.reduce((n, s) => n + s.items.length, 0)
  let written = 0
  for (const section of sections) {
    out.push(section.heading)
    for (const highlight of section.items) {
      out.push(highlightBlock(highlight, origin, citing))
      if (++written < total) out.push('---')
    }
  }
  if (!total) out.push('No highlights yet.')
  return out
}

const bookSource = (origin: string, slug: string) => `${origin}/account/highlights?book=${encodeURIComponent(slug)}`

export interface ExportBook {
  slug: string
  title: string
  author: string
  /** What a citation names; without it, the book's title and author alone. */
  source?: CitationSource
}

/** What a citation of `book` names. */
const sourceOf = (book: ExportBook): CitationSource =>
  book.source ?? { kind: 'book', title: book.title, author: book.author, publisher: null, year: null, url: null }

/** How `book`'s highlights are cited in `style`; a removed book has no title left to cite. */
export function citingOf(book: ExportBook & { removed?: boolean }, style: CitationStyle | null | undefined): Citing {
  return style && !book.removed ? { style, source: sourceOf(book) } : null
}

const citeProperty = (style: CitationStyle | null | undefined) => (style ? [['cite', style] as const] : [])

export function toMarkdown(
  book: ExportBook,
  highlights: readonly HighlightView[],
  { origin, now, cite }: ExportOptions,
): string {
  const properties = frontMatter([
    ['title', book.title],
    ...(book.author ? [['author', book.author] as const] : []),
    ['source', bookSource(origin, book.slug)],
    ['exported', { date: now }],
    ['highlights', highlights.length],
    ['notes', notesIn(highlights)],
    ...citeProperty(cite),
    ['tags', TAGS],
  ])
  const byline = [
    book.author,
    count(highlights.length, 'highlight', 'highlights'),
    `exported from ${SITE_NAME} on ${isoDate(now)}`,
  ]
    .filter(Boolean)
    .join(' · ')
  return `${[properties, `# ${escapeInline(book.title)}`, byline, ...bookBody(highlights, origin, 2, citingOf(book, cite))].join('\n\n')}\n`
}

export interface ExportAllBook extends ExportBook {
  removed: boolean
  highlights: readonly HighlightView[]
}

/** Books by title, case, accents and numbers considered, with removed books last. */
export function inTitleOrder<T extends ExportAllBook>(books: readonly T[]): T[] {
  return [...books].sort(
    (a, b) =>
      Number(a.removed) - Number(b.removed) ||
      naturalOrder.compare(a.title, b.title) ||
      compareCodeUnits(a.slug, b.slug),
  )
}

export function toMarkdownAll(books: readonly ExportAllBook[], { origin, now, cite }: ExportOptions): string {
  const ordered = inTitleOrder(books)
  const highlights = ordered.reduce((n, b) => n + b.highlights.length, 0)
  const notes = ordered.reduce((n, b) => n + notesIn(b.highlights), 0)
  const title = `${SITE_NAME} highlights`
  const out = [
    frontMatter([
      ['title', title],
      ['source', `${origin}/account/highlights`],
      ['exported', { date: now }],
      ['books', ordered.length],
      ['highlights', highlights],
      ['notes', notes],
      ...citeProperty(cite),
      ['tags', TAGS],
    ]),
    `# ${title}`,
    [
      count(ordered.length, 'book', 'books'),
      count(highlights, 'highlight', 'highlights'),
      count(notes, 'note', 'notes'),
      `exported from ${SITE_NAME} on ${isoDate(now)}`,
    ].join(' · '),
  ]
  if (!ordered.length) out.push('No highlights yet.')
  for (const book of ordered) {
    const counts = [
      count(book.highlights.length, 'highlight', 'highlights'),
      count(notesIn(book.highlights), 'note', 'notes'),
    ]
    const byline = book.removed
      ? [`\`${book.slug}\``, ...counts]
      : [book.author, ...counts, `[Open in ${SITE_NAME}](${bookSource(origin, book.slug)})`].filter(Boolean)
    out.push(
      `## ${escapeInline(book.title)}`,
      byline.join(' · '),
      ...bookBody(book.highlights, origin, 3, citingOf(book, cite)),
    )
  }
  return `${out.join('\n\n')}\n`
}

/** The extension of an export file in each format. */
export type ExportExtension = 'md' | 'csv' | 'json'

export function exportFileName(slug: string, title: string, ext: ExportExtension): string {
  const base = hasPrivateSlugPrefix(slug) ? titleFileBase(title) : slug
  return `${base}-highlights.${ext}`
}

export function exportAllFileName(now: Date, ext: ExportExtension): string {
  return `${slugify(SITE_NAME)}-highlights-${isoDate(now)}.${ext}`
}
