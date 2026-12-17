import { decodeEntities } from '../content/html-text.ts'
import { chapterPageHref } from '../content/navigation.ts'
import { isRunLang, type RunLang } from './langs.ts'

/** A runnable listing on a page, with the number its Run button has there, from 1. */
export interface PageListing {
  number: number
  lang: RunLang
  code: string
}

/** A listing among those above another: in a chapter, or in a repository's Markdown file. */
export interface ChapterListing extends PageListing {
  /** What its Run button opens it by, so an edit to it, and a run of it, are found again. */
  key: string
  /** Its page in the chapter, from 1; null in a file, which has no pages. */
  page: number | null
}

/**
 * A listing as `codeBlock` writes it (`src/shared/import/render.ts`). Nothing else writes `<pre data-lang="…">`, and
 * every `<` in a book's own text is escaped, so no text can look like one, and no tag is inside one.
 */
const LISTING = /<pre data-lang="([^"]*)">([^<]*)<\/pre>/g

/** The key of a page's listing, by the page's address. */
export const listingKey = (pageHref: string, number: number) => `${pageHref}#${number}`

/** A page's runnable listings, numbered as `RunButtons` numbers them, each with the code its text shows. */
export function pageListings(html: string): PageListing[] {
  const listings: PageListing[] = []
  for (const [, lang, code = ''] of html.matchAll(LISTING))
    if (isRunLang(lang)) listings.push({ number: listings.length + 1, lang, code: decodeEntities(code) })
  return listings
}

/** Every runnable listing of a chapter, in order across its pages. */
export const chapterListings = (
  bookSlug: string,
  chapter: { slug: string; pages: readonly string[] },
): ChapterListing[] =>
  chapter.pages.flatMap((html, i) =>
    pageListings(html).map((listing) => ({
      key: listingKey(chapterPageHref(bookSlug, chapter.slug, i + 1), listing.number),
      page: i + 1,
      ...listing,
    })),
  )

/** Those before the listing with `key`. Throws when it isn't among them, as when the book was imported again since. */
export function listingsBefore(listings: readonly ChapterListing[], key: string): ChapterListing[] {
  const at = listings.findIndex((listing) => listing.key === key)
  if (at === -1) throw new Error('The example is no longer in its chapter')
  return listings.slice(0, at)
}
