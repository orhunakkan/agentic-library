import '@tanstack/react-start/server-only'
import type { FilledField } from '../../shared/import/details.ts'
import type { OutboundProblem, SiteOptions } from '../outbound.ts'
import { googleCover, searchIsbn } from './google-books.ts'
import { cover, search, work } from './open-library.ts'
import { type FoundDetails, fetchedCover } from './store.ts'

/** What an ISBN's lookup came to: what it found, if anything, and the problem that kept it from finding more. */
export interface IsbnLookup {
  found: FoundDetails | null
  /** Whether a site knows the ISBN, though it may have had nothing the book was missing. */
  known: boolean
  problem: OutboundProblem | null
}

const unknown = (problem: OutboundProblem | null = null): IsbnLookup => ({ found: null, known: false, problem })

/** What a site gave, or nothing found when all of it is empty, so a match with nothing to add counts as none. */
const lookupOf = (found: FoundDetails, problem: OutboundProblem | null = null): IsbnLookup => ({
  found: found.cover || found.description || found.publishedYear || found.publisher || found.series ? found : null,
  known: true,
  problem,
})

async function fromOpenLibrary(
  isbn: string,
  missing: readonly FilledField[],
  options: SiteOptions,
): Promise<IsbnLookup> {
  const searched = await search({ by: 'isbn', isbn }, options)
  if (!searched.ok) return unknown(searched.problem)
  const [match] = searched.value
  if (!match) return unknown()
  const described = missing.includes('description') ? await work(match.work, options) : null
  const inSeries = missing.includes('series')
  /** Only the edition that carries the ISBN says who published the reader's. */
  const edition = match.edition?.isbns.includes(isbn) ? match.edition : null
  const pictured = missing.includes('cover') && match.coverId !== null ? await cover(match.coverId, options) : null
  return lookupOf(
    {
      source: 'open-library',
      isbn,
      description: described?.ok ? described.value.description : null,
      publishedYear: missing.includes('year') ? match.year : null,
      publisher: missing.includes('publisher') ? (edition?.publisher ?? null) : null,
      series: inSeries ? match.series : null,
      seriesNumber: inSeries ? match.seriesNumber : null,
      cover: fetchedCover(pictured, 'open-library').cover,
      work: match.work,
    },
    [described, pictured].find((answer) => answer?.ok === false)?.problem,
  )
}

/** Google Books may answer an ISBN with other books, so only a volume that carries the ISBN is taken. */
async function fromGoogleBooks(
  isbn: string,
  missing: readonly FilledField[],
  options: SiteOptions,
): Promise<IsbnLookup> {
  const searched = await searchIsbn(isbn, options)
  if (!searched) return unknown()
  if (!searched.ok) return unknown(searched.problem)
  const match = searched.value.find((volume) => volume.isbns.includes(isbn))
  if (!match) return unknown()
  const pictured = missing.includes('cover') && match.thumb ? await googleCover(match.thumb, options) : null
  return lookupOf(
    {
      source: 'google-books',
      isbn,
      description: missing.includes('description') ? match.description : null,
      publishedYear: missing.includes('year') ? match.year : null,
      publisher: missing.includes('publisher') ? match.publisher : null,
      series: null,
      seriesNumber: null,
      cover: fetchedCover(pictured, 'google-books').cover,
      work: null,
    },
    pictured?.ok === false ? pictured.problem : null,
  )
}

/**
 * Looks an ISBN up for the details a book is `missing`, and asks for nothing else. Open Library is asked first, and
 * Google Books, when the operator set its key, if Open Library doesn't know the ISBN or gave neither a cover nor a
 * description, or the year alone, that the book is missing. A publisher or a series isn't worth asking a second site.
 * What Google Books doesn't give is kept from Open Library, its work for the link back included.
 */
export async function findByIsbn(
  isbn: string,
  missing: readonly FilledField[],
  options: SiteOptions = {},
): Promise<IsbnLookup> {
  const openLibrary = await fromOpenLibrary(isbn, missing, options)
  const { found } = openLibrary
  const lacksText = missing.includes('cover') || missing.includes('description')
  const enough = lacksText
    ? found?.cover || found?.description
    : !missing.includes('year') || Boolean(found?.publishedYear)
  if (openLibrary.known && enough) return openLibrary
  const google = await fromGoogleBooks(isbn, missing, options)
  const problem = openLibrary.problem ?? google.problem
  const known = openLibrary.known || google.known
  if (!google.found || !found) return { found: google.found ?? found, known, problem }
  return {
    found: {
      ...google.found,
      publishedYear: google.found.publishedYear ?? found.publishedYear,
      publisher: google.found.publisher ?? found.publisher,
      series: found.series,
      seriesNumber: found.seriesNumber,
      work: found.work,
    },
    known,
    problem,
  }
}
