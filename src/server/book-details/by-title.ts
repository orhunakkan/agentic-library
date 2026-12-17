import '@tanstack/react-start/server-only'
import type { FilledField } from '../../shared/import/details.ts'
import { comparable, lookupTitle, sameAuthor, titleFit, titleKey } from '../../shared/import/same-book.ts'
import type { Fetched, OutboundProblem, SiteOptions } from '../outbound.ts'
import { googleCover, searchTitle } from './google-books.ts'
import { librivoxCover, searchLibrivox } from './librivox.ts'
import { cover, search, work } from './open-library.ts'
import { fieldText, type OpenLibraryMatch } from './open-library-parse.ts'
import { type FoundOffer, fetchedCover } from './store.ts'

export interface TitledBook {
  title: string
  author: string
  language: string
  /** An audiobook's length; null for a book to read. */
  audioMs: number | null
}

/** What a lookup by title came to: the match to offer, if any, and the first problem a site had. */
export interface TitleLookup {
  offer: FoundOffer | null
  problem: OutboundProblem | null
}

/** A site's one match for a book, and how to fetch what the book may lack. */
interface SiteMatch {
  match: Omit<FoundOffer, 'description' | 'cover'>
  describe: () => Promise<Fetched<string | null>>
  picture: (() => Promise<Fetched<Uint8Array>>) | null
}

type Site = (book: TitledBook, options: SiteOptions) => Promise<Fetched<SiteMatch | null>>

const NO_MATCH: Fetched<null> = { ok: true, value: null }
const given = (description: string | null) => async (): Promise<Fetched<string | null>> => ({
  ok: true,
  value: description,
})

/** How far a recording's length may be from the audiobook's, as a share of it. */
const LENGTH_SLACK = 0.01

/** Whether every word of one of the authors' last names is in the book's author. */
function namesAuthor(author: string, lastNames: readonly string[]): boolean {
  const words = new Set(comparable(author).split(' '))
  return lastNames.map(comparable).some((name) => name !== '' && name.split(' ').every((word) => words.has(word)))
}

/**
 * An audiobook's recording on LibriVox: the same main title and author, and the nearest length, within 1%. The length
 * tells one volunteer's recording from another's, and from a bought one.
 */
const fromLibrivox: Site = async ({ title, author, audioMs }, options) => {
  if (!audioMs) return NO_MATCH
  const searched = await searchLibrivox(title, options)
  if (!searched.ok) return searched
  const main = { title: lookupTitle(title) }
  const off = ({ seconds }: { seconds: number }) => Math.abs(seconds * 1000 - audioMs)
  const [recording] = searched.value
    .filter(
      (recorded) =>
        titleFit(main, { title: lookupTitle(recorded.title), subtitle: null }) !== null &&
        namesAuthor(
          author,
          recorded.authors.map(({ lastName }) => lastName),
        ) &&
        off(recorded) <= audioMs * LENGTH_SLACK,
    )
    .sort((a, b) => off(a) - off(b))
  if (!recording) return NO_MATCH
  const { cover: address } = recording
  return {
    ok: true,
    value: {
      match: {
        source: 'librivox',
        url: recording.url,
        work: null,
        title: recording.title,
        author: recording.authors.find(({ lastName }) => namesAuthor(author, [lastName]))?.name ?? null,
        publishedYear: recording.year,
        series: null,
        seriesNumber: null,
      },
      describe: given(recording.description),
      picture: address ? () => librivoxCover(address, options) : null,
    },
  }
}

interface Candidate {
  title: string
  subtitle: string | null
}

/**
 * The first match by one of the book's authors with exactly its title, else the first with a title that is close, with
 * the title and the author's name that fitted. `titlesOf` gives each title a match goes by.
 */
function bestFit<T extends { author: string | null; otherAuthors: string[] }>(
  book: TitledBook,
  matches: readonly T[],
  titlesOf: (match: T) => Candidate[],
): { match: T; title: string; author: string } | null {
  const fits = matches.flatMap((match) => {
    const names = match.author === null ? match.otherAuthors : [match.author, ...match.otherAuthors]
    const author = names.find((name) => sameAuthor(book.author, name))
    if (author === undefined) return []
    return titlesOf(match).map((titled) => ({ match, author, titled, fit: titleFit(book, titled) }))
  })
  const best = fits.find(({ fit }) => fit === 'exact') ?? fits.find(({ fit }) => fit === 'close')
  if (!best) return null
  const { match, author, titled } = best
  /** Shown with its subtitle, by which the reader tells a retelling from the book. */
  const title = fieldText(titled.subtitle ? `${titled.title}: ${titled.subtitle}` : titled.title, 300)
  return { match, author, title: title ?? titled.title }
}

/**
 * The titles a work goes by: its own, and its edition's. An edition that leaves out the subtitle of its work keeps it
 * here, as it may be all that tells a retelling from the book.
 */
function openLibraryTitles({ title, subtitle, edition }: OpenLibraryMatch): Candidate[] {
  if (!edition?.title) return [{ title, subtitle }]
  const inherited = titleKey(edition.title) === titleKey(title) ? subtitle : null
  return [
    { title, subtitle },
    { title: edition.title, subtitle: edition.subtitle ?? inherited },
  ]
}

const fromOpenLibrary: Site = async (book, options) => {
  const searched = await search({ by: 'title', title: lookupTitle(book.title), author: book.author }, options)
  if (!searched.ok) return searched
  const best = bestFit(book, searched.value, openLibraryTitles)
  if (!best) return NO_MATCH
  const { match, title, author } = best
  const { coverId } = match
  return {
    ok: true,
    value: {
      match: {
        source: 'open-library',
        url: `https://openlibrary.org/works/${match.work}`,
        work: match.work,
        title,
        author,
        publishedYear: match.year,
        series: match.series,
        seriesNumber: match.seriesNumber,
      },
      describe: async () => {
        const described = await work(match.work, options)
        return described.ok ? { ok: true, value: described.value.description } : described
      },
      picture: coverId === null ? null : () => cover(coverId, options),
    },
  }
}

/** A language tag's first part, such as "en" of "en-GB". */
const primaryTag = (tag: string) => tag.toLowerCase().split(/[-_]/, 1)[0]

const fromGoogleBooks: Site = async (book, options) => {
  const searched = await searchTitle(lookupTitle(book.title), book.author, options)
  if (!searched) return NO_MATCH
  if (!searched.ok) return searched
  const inLanguage = searched.value.filter(
    ({ language }) => language === null || primaryTag(language) === primaryTag(book.language),
  )
  const best = bestFit(book, inLanguage, ({ title, subtitle }) => [{ title, subtitle }])
  if (!best) return NO_MATCH
  const { match, title, author } = best
  const { thumb } = match
  return {
    ok: true,
    value: {
      match: {
        source: 'google-books',
        url: `https://books.google.com/books?id=${match.volume}`,
        work: null,
        title,
        author,
        publishedYear: match.year,
        series: null,
        seriesNumber: null,
      },
      describe: given(match.description),
      picture: thumb ? () => googleCover(thumb, options) : null,
    },
  }
}

const SITES: readonly Site[] = [fromLibrivox, fromOpenLibrary, fromGoogleBooks]

/**
 * Looks a book up by its title and author, for a match the reader is asked to confirm: an audiobook on LibriVox first,
 * then any book on Open Library, then on Google Books when the operator set its key. The first match that has a cover or
 * a description the book is `missing` is the one; a site that fails is noted, and the next is asked. A match names no
 * publisher, as a title doesn't name an edition.
 *
 * `readBook` is asked before each site, and answers null once the book may not be looked up any more: its reader turned
 * that off, or deleted it. Nothing is asked after that.
 */
export async function findByTitle(
  readBook: () => Promise<TitledBook | null>,
  missing: readonly FilledField[],
  options: SiteOptions = {},
): Promise<TitleLookup> {
  let problem: OutboundProblem | null = null
  for (const site of SITES) {
    const book = await readBook()
    if (!book) break
    const found = await site(book, options)
    if (!found.ok) {
      problem ??= found.problem
      continue
    }
    if (!found.value) continue
    const { match, describe, picture } = found.value
    const described = missing.includes('description') ? await describe() : null
    const pictured = missing.includes('cover') && picture ? await picture() : null
    for (const answer of [described, pictured]) if (answer?.ok === false) problem ??= answer.problem
    const description = described?.ok ? described.value : null
    const { cover } = fetchedCover(pictured, match.source)
    if (description || cover) return { offer: { ...match, description, cover }, problem }
  }
  return { offer: null, problem }
}
