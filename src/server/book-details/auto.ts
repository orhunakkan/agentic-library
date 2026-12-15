import '@tanstack/react-start/server-only'
import type { FilledField } from '../../shared/import/details.ts'
import { cover, type OpenLibraryOptions, type OpenLibraryProblem, search, work } from './open-library.ts'
import { type FoundDetails, fetchedCover } from './store.ts'

/** What an ISBN's lookup came to: what it found, if anything, and the problem that kept it from finding more. */
export interface IsbnLookup {
  found: FoundDetails | null
  problem: OpenLibraryProblem | null
}

/** Looks an ISBN up for the details a book is `missing`, and asks for nothing else. */
export async function findByIsbn(
  isbn: string,
  missing: readonly FilledField[],
  options: OpenLibraryOptions = {},
): Promise<IsbnLookup> {
  const searched = await search({ by: 'isbn', isbn }, options)
  if (!searched.ok) return { found: null, problem: searched.problem }
  const [match] = searched.value
  if (!match) return { found: null, problem: null }
  const described = missing.includes('description') ? await work(match.work, options) : null
  const pictured = missing.includes('cover') && match.coverId !== null ? await cover(match.coverId, options) : null
  return {
    found: {
      source: 'open-library',
      description: described?.ok ? described.value.description : null,
      publishedYear: missing.includes('year') ? match.year : null,
      cover: pictured && fetchedCover(pictured, 'open-library').cover,
      work: match.work,
    },
    problem: [described, pictured].find((answer) => answer?.ok === false)?.problem ?? null,
  }
}
