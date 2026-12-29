import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { type Anchor, contextAt, contextBounds, isHigh, resolve } from '~/shared/highlights/anchor'
import { CITATION_STYLES, type CitationStyle, citation } from '~/shared/highlights/citation'
import { HIGHLIGHT_COLORS } from '~/shared/highlights/colors'
import { toCsv } from '~/shared/highlights/csv'
import { escapeInline } from '~/shared/highlights/escape'
import { findPassage, MAX_CONTEXT } from '~/shared/highlights/find-passage'
import { type HighlightView, inReadingOrder } from '~/shared/highlights/group'
import { type HighlightsExport, toJson } from '~/shared/highlights/json'
import { citingOf, type ExportAllBook, inTitleOrder, toMarkdown, toMarkdownAll } from '~/shared/highlights/markdown'
import type { BookPage } from '~/shared/highlights/page-text'
import { HIGHLIGHT_STYLES } from '~/shared/highlights/styles'
import { assertProperty, unicodeTextArb } from '../../../support/shared/arbitraries'

const IS_DROPPED = /[\s\u00ad]/
const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff

/** Valid code-point boundary indexes in `text`, so slices never cut a UTF-16 surrogate pair in half. */
function codePointBoundaries(text: string): number[] {
  const boundaries: number[] = []
  for (let i = 0; i < text.length; i++) {
    if (!isLow(text.charCodeAt(i))) boundaries.push(i)
  }
  boundaries.push(text.length)
  return boundaries
}

/** Page text paired with a valid non-empty slice `[start, end]` on code-point boundaries. */
const anchoredSliceArb = unicodeTextArb
  .filter((text) => text.length > 0 && text.length <= MAX_CONTEXT)
  .chain((text) => {
    const boundaries = codePointBoundaries(text)
    return fc
      .tuple(fc.integer({ min: 0, max: boundaries.length - 2 }), fc.integer({ min: 1, max: boundaries.length - 1 }))
      .map(([rawStart, rawEnd]) => {
        const startIndex = Math.min(rawStart, rawEnd - 1)
        const endIndex = Math.max(rawStart + 1, rawEnd)
        return {
          text,
          start: boundaries[startIndex] as number,
          end: boundaries[endIndex] as number,
        }
      })
  })

/** Non-empty slice whose first and last code units are non-whitespace so `findPassage` recovers the exact range. */
const findableSliceArb = anchoredSliceArb.filter(
  ({ text, start, end }) =>
    !IS_DROPPED.test(text.charAt(start)) && !IS_DROPPED.test(text.charAt(end - 1)) && !isHigh(text.charCodeAt(end - 1)),
)

const nastyFieldArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: unicodeTextArb },
  {
    weight: 2,
    arbitrary: fc
      .tuple(
        fc.constantFrom('=SUM(A1:A2)', '+cmd|calc', '-2+3', '@HYPERLINK("x")', '\tindented', '\rcr'),
        unicodeTextArb,
      )
      .map(([prefix, rest]) => `${prefix}${rest}`),
  },
  {
    weight: 2,
    arbitrary: fc
      .tuple(
        unicodeTextArb,
        fc.constantFrom('"', '""', ',', '\n', '\r\n', '# heading', '> quote', '[a](b)'),
        unicodeTextArb,
      )
      .map(([before, tricky, after]) => `${before}${tricky}${after}`),
  },
)

const slugArb: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-'),
  minLength: 1,
  maxLength: 20,
})

const tagArb: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-'),
  minLength: 1,
  maxLength: 12,
})

const highlightViewArb: fc.Arbitrary<HighlightView> = fc
  .record({
    id: fc.uuid(),
    color: fc.constantFrom(...HIGHLIGHT_COLORS),
    style: fc.constantFrom(...HIGHLIGHT_STYLES),
    note: fc.option(nastyFieldArb, { nil: null }),
    tags: fc.array(tagArb, { maxLength: 4 }),
    text: nastyFieldArb.filter((value) => value.length > 0),
    hasPlace: fc.boolean(),
    chapterIndex: fc.integer({ min: 0, max: 12 }),
    chapterTitle: nastyFieldArb,
    page: fc.integer({ min: 1, max: 50 }),
    position: fc.integer({ min: 0, max: 100 }),
    start: fc.integer({ min: 0, max: 500 }),
    length: fc.integer({ min: 1, max: 100 }),
    createdAt: fc
      .integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2030, 0, 1) })
      .map((ms) => new Date(ms).toISOString()),
    updatedAt: fc
      .integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2030, 0, 1) })
      .map((ms) => new Date(ms).toISOString()),
  })
  .map((row) => ({
    id: row.id,
    color: row.color,
    style: row.style,
    note: row.note,
    tags: row.tags,
    text: row.text,
    status: row.hasPlace ? ('ok' as const) : ('missing' as const),
    place: row.hasPlace
      ? {
          chapterIndex: row.chapterIndex,
          chapterTitle: row.chapterTitle,
          chapter: `ch-${row.chapterIndex + 1}`,
          page: row.page,
          pageHref: `/read/book/ch-${row.chapterIndex + 1}/${row.page}`,
          href: `/read/book/ch-${row.chapterIndex + 1}/${row.page}#highlight-${row.id}`,
          label: `Ch. ${row.chapterIndex + 1}, p. ${row.page}`,
          position: row.position,
          start: row.start,
          end: row.start + row.length,
        }
      : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }))

const exportBookArb: fc.Arbitrary<ExportAllBook> = fc.record({
  slug: slugArb,
  title: nastyFieldArb.filter((value) => value.length > 0),
  author: nastyFieldArb,
  removed: fc.boolean(),
  highlights: fc.array(highlightViewArb, { maxLength: 5 }),
})

const citeArb: fc.Arbitrary<CitationStyle | null> = fc.oneof(fc.constant(null), fc.constantFrom(...CITATION_STYLES))

function makePage(text: string): BookPage {
  return {
    chapterIndex: 0,
    chapterTitle: 'Chapter 1',
    chapterSlug: 'ch-1',
    page: 1,
    href: '/read/demo/ch-1/1',
    label: 'Ch. 1, p. 1',
    text,
  }
}

describe('highlight anchoring and passage lookup properties', () => {
  it('resolves any anchored non-empty slice back to its exact range and preserves surrogate boundaries', async () => {
    await assertProperty(
      fc.property(anchoredSliceArb, ({ text, start, end }) => {
        const page = makePage(text)
        const { exact, prefix, suffix } = contextAt(text, start, end)
        expect(exact).toBe(text.slice(start, end))
        const anchor: Anchor = {
          chapter: page.chapterSlug,
          page: page.page,
          start,
          end,
          exact,
          prefix,
          suffix,
        }
        expect(resolve(anchor, [page])).toEqual({ status: 'ok', pageIndex: 0, start, end })

        /** Shifting the page text forces `resolve` to re-locate the passage via its exact text and context. */
        const shiftPrefix = '§shift§'
        const shiftedText = `${shiftPrefix}${text}`
        const shiftedPage = makePage(shiftedText)
        const moved = resolve(anchor, [shiftedPage])
        expect(moved.status).not.toBe('missing')
        if (moved.status !== 'missing') {
          expect(moved.pageIndex).toBe(0)
          expect(shiftedText.slice(moved.start, moved.end)).toBe(exact)
        }
      }),
    )
  })

  it('locates any non-whitespace slice via findPassage with surrounding context to the exact range', async () => {
    await assertProperty(
      fc.property(findableSliceArb, ({ text, start, end }) => {
        const page = makePage(text)
        const exact = text.slice(start, end)
        const { from, to } = contextBounds(text, start, end, MAX_CONTEXT)
        const before = text.slice(from, start)
        const after = text.slice(end, to)
        expect(findPassage([page], exact, { before, after })).toEqual({
          found: { pageIndex: 0, start, end },
        })
      }),
    )
  })
})

const FORMULA_START_RE = /^[=+\-@\t\r]/
const INLINE_SYNTAX_CHARS = new Set([...'\\`*_[]<>&#$%=~|^'])
const LEADING_BLOCK_MARKER_RE = /^\s*(?:[#>*+-]|\d+[.)])/

/** Independent RFC 4180 CSV parser (strict CRLF line endings, quoted fields with doubled-quote escapes). */
function parseRfc4180(input: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let index = 0

  while (index < input.length) {
    let field = ''
    if (input[index] === '"') {
      index++
      let closed = false
      while (index < input.length) {
        if (input[index] === '"') {
          if (input[index + 1] === '"') {
            field += '"'
            index += 2
          } else {
            index++
            closed = true
            break
          }
        } else {
          field += input[index]
          index++
        }
      }
      if (!closed) throw new Error('unterminated quoted CSV field')
    } else {
      while (index < input.length && input[index] !== ',' && input[index] !== '\r') {
        field += input[index]
        index++
      }
    }

    row.push(field)
    if (input[index] === ',') {
      index++
      continue
    }
    if (input[index] === '\r' && input[index + 1] === '\n') {
      rows.push(row)
      row = []
      index += 2
      continue
    }
    throw new Error(`unexpected CSV delimiter at offset ${index}`)
  }

  if (row.length > 0) throw new Error('CSV ended without CRLF')
  return rows
}

/** True when `line` contains no unescaped Markdown/Obsidian inline syntax character. */
function hasNoUnescapedInlineSyntax(line: string): boolean {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') {
      i++
      continue
    }
    if (INLINE_SYNTAX_CHARS.has(line[i] as string)) return false
  }
  return true
}

describe('highlight exporter properties', () => {
  const origin = 'https://folio.example'
  const now = new Date('2026-06-15T12:00:00.000Z')

  it('produces valid RFC 4180 CSV with exact dimensions, formula-injection neutralisation, and exact cell values', async () => {
    await assertProperty(
      fc.property(fc.array(exportBookArb, { maxLength: 4 }), citeArb, (books, cite) => {
        const options = { origin, now, cite }
        const csv = toCsv(books, options)
        expect(csv.startsWith('\uFEFF')).toBe(true)
        expect(csv.endsWith('\r\n')).toBe(true)

        const rows = parseRfc4180(csv.slice(1))
        const expectedColCount = cite ? 14 : 13
        const totalHighlights = books.reduce((sum, book) => sum + book.highlights.length, 0)
        expect(rows).toHaveLength(1 + totalHighlights)

        for (const row of rows) {
          expect(row).toHaveLength(expectedColCount)
          for (const cell of row) {
            expect(FORMULA_START_RE.test(cell)).toBe(false)
          }
        }

        const expectedRows: string[][] = []
        for (const book of inTitleOrder(books)) {
          const citing = citingOf(book, cite)
          for (const highlight of inReadingOrder(book.highlights)) {
            const rawValues = [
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
            if (cite) rawValues.push(citing ? citation(citing.style, citing.source, highlight.place).text : '')
            expectedRows.push(rawValues)
          }
        }

        for (let rowIndex = 0; rowIndex < expectedRows.length; rowIndex++) {
          const parsedRow = rows[rowIndex + 1] as string[]
          const rawRow = expectedRows[rowIndex] as string[]
          for (let col = 0; col < rawRow.length; col++) {
            const raw = rawRow[col] as string
            const expectedCell = FORMULA_START_RE.test(raw) ? `'${raw}` : raw
            expect(parsedRow[col]).toBe(expectedCell)
          }
        }
      }),
    )
  })

  it('escapes inline Markdown losslessly, prefixes and escapes every quote line, and preserves notes verbatim', async () => {
    const markdownTextArb = fc.oneof(
      nastyFieldArb.filter((value) => value.length > 0),
      fc
        .array(
          fc.oneof(
            fc.constantFrom(
              '# heading',
              '> quote',
              '- item',
              '* bullet',
              '+ plus',
              '1. ordered',
              '2) paren',
              '  - nested',
            ),
            nastyFieldArb,
          ),
          { minLength: 1, maxLength: 5 },
        )
        .map((lines) => lines.join('\n'))
        .filter((value) => value.length > 0),
    )

    await assertProperty(
      fc.property(nastyFieldArb, (text) => {
        const escaped = escapeInline(text)
        expect(escaped.replace(/\\([\\`*_[\]<>&#$%=~|^])/g, '$1')).toBe(text)
        expect(hasNoUnescapedInlineSyntax(escaped)).toBe(true)
      }),
    )

    await assertProperty(
      fc.property(highlightViewArb, markdownTextArb, citeArb, (baseHighlight, quoteText, cite) => {
        const highlight: HighlightView = {
          ...baseHighlight,
          text: quoteText,
          place: baseHighlight.place ? { ...baseHighlight.place, chapterTitle: 'Chapter One' } : null,
        }
        const book: ExportAllBook = {
          slug: 'demo-book',
          title: 'Demo Book',
          author: 'Ada Lovelace',
          removed: false,
          highlights: [highlight],
        }
        const options = { origin, now, cite }

        const rendered = toMarkdown(book, [highlight], options)
        expect(rendered.startsWith('---\n')).toBe(true)
        expect(rendered.endsWith('\n')).toBe(true)

        const renderedAll = toMarkdownAll([book], options)
        expect(renderedAll.startsWith('---\n')).toBe(true)
        expect(renderedAll.endsWith('\n')).toBe(true)

        /** Locate the rendered blockquote immediately after the section heading (`## ...`). */
        const bodyAfterFrontMatter = rendered.slice(rendered.indexOf('\n---\n\n') + '\n---\n\n'.length)
        const sectionHeadingMarker = '\n\n## '
        const headingIndex = bodyAfterFrontMatter.indexOf(sectionHeadingMarker)
        expect(headingIndex).toBeGreaterThan(-1)
        const afterHeadingLine = bodyAfterFrontMatter.indexOf('\n\n', headingIndex + sectionHeadingMarker.length)
        const afterHeading = bodyAfterFrontMatter.slice(afterHeadingLine + 2)
        const quoteEnd = afterHeading.indexOf('\n\n')
        const renderedQuote = quoteEnd === -1 ? afterHeading.replace(/\n$/, '') : afterHeading.slice(0, quoteEnd)

        const quoteLines = renderedQuote.split('\n')
        const sourceLines = quoteText.split('\n')
        expect(quoteLines).toHaveLength(sourceLines.length)

        for (let i = 0; i < quoteLines.length; i++) {
          const renderedLine = quoteLines[i] as string
          const sourceLine = sourceLines[i] as string
          expect(renderedLine.startsWith('>')).toBe(true)
          if (sourceLine === '') {
            expect(renderedLine).toBe('>')
          } else {
            expect(renderedLine.startsWith('> ')).toBe(true)
            const content = renderedLine.slice(2)
            expect(LEADING_BLOCK_MARKER_RE.test(content)).toBe(false)
            expect(hasNoUnescapedInlineSyntax(content)).toBe(true)
          }
        }

        if (highlight.note) {
          expect(rendered).toContain(`\n\n${highlight.note}`)
        }
      }),
    )
  })

  it('JSON export round-trips every book and highlight field losslessly in title and reading order', async () => {
    await assertProperty(
      fc.property(fc.array(exportBookArb, { maxLength: 4 }), citeArb, (books, cite) => {
        const options = { origin, now, cite }
        const parsed = JSON.parse(toJson(books, options)) as HighlightsExport

        expect(parsed.format).toBe('folio-highlights')
        expect(parsed.version).toBe(1)
        expect(parsed.exportedAt).toBe(now.toISOString())
        expect(parsed.citationStyle).toBe(cite)

        const expectedBooks = inTitleOrder(books)
        expect(parsed.books).toHaveLength(expectedBooks.length)

        for (let i = 0; i < expectedBooks.length; i++) {
          const sourceBook = expectedBooks[i] as ExportAllBook
          const exportedBook = parsed.books[i] as HighlightsExport['books'][number]
          expect(exportedBook.book).toBe(sourceBook.slug)
          expect(exportedBook.title).toBe(sourceBook.title)
          expect(exportedBook.author).toBe(sourceBook.author)
          expect(exportedBook.removed).toBe(sourceBook.removed)

          const expectedHighlights = inReadingOrder(sourceBook.highlights)
          expect(exportedBook.highlights).toHaveLength(expectedHighlights.length)

          for (let j = 0; j < expectedHighlights.length; j++) {
            const sourceHighlight = expectedHighlights[j] as HighlightView
            const exportedHighlight = exportedBook.highlights[
              j
            ] as HighlightsExport['books'][number]['highlights'][number]
            expect(exportedHighlight.id).toBe(sourceHighlight.id)
            expect(exportedHighlight.text).toBe(sourceHighlight.text)
            expect(exportedHighlight.note).toBe(sourceHighlight.note)
            expect(exportedHighlight.tags).toEqual(sourceHighlight.tags)
            expect(exportedHighlight.color).toBe(sourceHighlight.color)
            expect(exportedHighlight.style).toBe(sourceHighlight.style)
            expect(exportedHighlight.chapterTitle).toBe(sourceHighlight.place?.chapterTitle ?? null)
            expect(exportedHighlight.label).toBe(sourceHighlight.place?.label ?? null)
            expect(exportedHighlight.url).toBe(sourceHighlight.place ? `${origin}${sourceHighlight.place.href}` : null)
            expect(exportedHighlight.createdAt).toBe(sourceHighlight.createdAt)
            expect(exportedHighlight.updatedAt).toBe(sourceHighlight.updatedAt)
          }
        }
      }),
    )
  })
})
