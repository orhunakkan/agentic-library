import '@tanstack/react-start/server-only'
import { siteOf } from '../../shared/articles/contract.ts'
import { privateBookSlug } from '../../shared/content/book-slug.ts'
import { htmlTextBlocks } from '../../shared/content/html-text.ts'
import type { BookContent } from '../../shared/content/schema.ts'
import { articleText } from '../articles/summary.ts'
import { escaped } from '../articles/summary-prompt.ts'
import { cut } from '../ask/context.ts'
import { loadAudiobook } from '../audiobooks/store.ts'
import { openTextBook } from '../books/book.ts'
import type { Db } from '../db.ts'
import type { TaggableHighlight } from '../highlights/tagging.ts'
import { articleSummary, loadBookPage } from '../user-books.ts'

/** The most characters sent about one book or article, and about one highlight, escaped as the message holds them. */
export const BOOK_CHARS = 3_000
export const HIGHLIGHT_CHARS = 1_000

/** The most characters of each part of a book's digest, which add up, with their labels, to less than BOOK_CHARS. */
const MAX = { title: 200, by: 100, language: 35, description: 800, chapters: 700, opening: 1_000, summary: 2_000 }

/** A chapter this long is taken for the book's text, where a shorter one may be a title page or a preface. */
const OPENING_FROM = 2_000

/** What a digest is made from. */
export interface BookFacts {
  title: string
  by: { author: string } | { site: string }
  language: string
  description: string | null
  /** An article's summary, sent in place of its description, chapters and text. */
  summary: string | null
  chapterTitles: readonly string[]
  /** Each chapter's paragraphs, read only as far as the opening is looked for. */
  chapters: Iterable<readonly string[]>
}

/** The first chapter with at least OPENING_FROM characters of text, or else the first. */
function openingOf(chapters: Iterable<readonly string[]>): readonly string[] {
  let first: readonly string[] | null = null
  for (const blocks of chapters) {
    first ??= blocks
    if (blocks.reduce((total, block) => total + block.length, 0) >= OPENING_FROM) return blocks
  }
  return first ?? []
}

const labelled = (parts: readonly [label: string, text: string][]) =>
  parts
    .filter(([, text]) => text)
    .map(([label, text]) => `${label}: ${text}`)
    .join('\n')

/** Text as the message holds it, at most about `max` characters of it. */
const part = (text: string, max: number) => cut(escaped(text.trim()), max)

/** What is sent about one book or article, at most BOOK_CHARS characters, escaped. */
export function digestText(facts: BookFacts): string {
  const { title, by, language, description, summary, chapterTitles, chapters } = facts
  return labelled([
    ['Title', part(title, MAX.title)],
    'site' in by ? ['Site', part(by.site, MAX.by)] : ['Author', part(by.author, MAX.by)],
    ['Language', part(language, MAX.language)],
    ...(summary
      ? ([['Summary', part(summary, MAX.summary)]] as const)
      : ([
          ['Description', part(description ?? '', MAX.description)],
          ['Chapters', part(chapterTitles.join('; '), MAX.chapters)],
          ['Opening', articleText(openingOf(chapters).map(escaped), MAX.opening)],
        ] as const)),
  ] as [string, string][])
}

/** A book's chapters as paragraphs, each made only when it is asked for. */
function* chapterBlocks(content: BookContent): Generator<string[]> {
  if (content.kind === 'chapter') for (const { pages } of content.chapters) yield pages.flatMap(htmlTextBlocks)
}

/** What is sent about one of the reader's own books, articles or audiobooks; null when it can't be read. */
export async function bookDigest(db: Db, userId: number, bookId: string): Promise<string | null> {
  const page = await loadBookPage(db, userId, bookId)
  if (!page) {
    const audiobook = await loadAudiobook(db, userId, bookId)
    return (
      audiobook &&
      digestText({
        title: audiobook.title,
        by: { author: audiobook.author },
        language: audiobook.language,
        description: audiobook.details.description,
        summary: null,
        chapterTitles: audiobook.chapters.map((chapter) => chapter.title),
        chapters: [],
      })
    )
  }
  const article = page.articleUrl
  const summary = article === null ? null : await articleSummary(db, userId, bookId)
  const book = summary ? null : await openTextBook(db, userId, privateBookSlug(bookId))
  return digestText({
    title: page.title,
    by: article === null ? { author: page.author } : { site: siteOf(article) },
    language: page.language,
    description: page.details.description,
    summary,
    /** An article's one chapter only repeats its title. */
    chapterTitles: article === null ? page.chapters.map((chapter) => chapter.title) : [],
    chapters: book ? chapterBlocks(await book.content()) : [],
  })
}

/** What is sent about one highlight, at most HIGHLIGHT_CHARS characters, escaped. */
export function highlightDigest({
  quote,
  note,
  bookTitle,
  bookAuthor,
}: Pick<TaggableHighlight, 'quote' | 'note' | 'bookTitle' | 'bookAuthor'>): string {
  const text = labelled([
    ['Passage', part(quote, 600)],
    ['Note', part(note ?? '', 300)],
  ])
  if (!bookTitle) return text
  const label = '\nBook: '
  const book = bookAuthor ? `${bookTitle}, by ${bookAuthor}` : bookTitle
  return `${text}${label}${part(book, HIGHLIGHT_CHARS - text.length - label.length - 1)}`
}
