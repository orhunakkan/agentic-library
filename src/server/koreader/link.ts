import '@tanstack/react-start/server-only'
import { KOREADER_LINK_MAX_BYTES, KOREADER_MAX_FRAGMENTS, type KoreaderState } from '../../shared/koreader/source.ts'
import { isInt, isObject, isOneOf, only } from '../../shared/lib/json-shape.ts'
import { isUuid } from '../../shared/uuid.ts'
import { noStoreJson } from '../auth.ts'
import type { Db } from '../db.ts'
import { hasSyncKey } from '../opds/keys.ts'
import { signedInEndpoints } from '../signed-in.ts'
import { importedBookChapters } from '../user-books.ts'
import { fileFor, type LinkInput, linkFile, unlinkFile } from './files.ts'

const MAX_TITLES = 1000
const TITLE_MAX = 300
const MAX_PDF_PAGES = 2000
const FORMATS = ['epub', 'pdf'] as const

const MD5 = /^[0-9a-f]{32}$/
const isMd5 = (value: unknown): value is string => typeof value === 'string' && MD5.test(value)

/** A link as the browser sends it: the file's digests, and the spine map with the titles it was made against. */
export interface LinkBody extends LinkInput {
  chapters: string[] | null
}

function fragmentsOf(value: unknown): (number | null)[] | null | undefined {
  if (value === undefined) return null
  if (!Array.isArray(value) || value.length > KOREADER_MAX_FRAGMENTS) return undefined
  return value.every((entry) => entry === null || isInt(entry, 0, KOREADER_MAX_FRAGMENTS)) ? value : undefined
}

function titlesOf(value: unknown): string[] | null | undefined {
  if (value === undefined) return null
  if (!Array.isArray(value) || value.length > MAX_TITLES) return undefined
  return value.every((title) => typeof title === 'string' && title.length <= TITLE_MAX) ? value : undefined
}

/**
 * The body of `POST /account/books/<id>/koreader`: a link (`partialMd5`, `nameMd5`, `format`, and for an EPUB
 * `fragments` with the `chapters` they were made against, for a PDF `pdfPages`), or `{ unlink: true }`. Null for
 * anything else.
 */
export function parseLinkBody(value: unknown): LinkBody | { unlink: true } | null {
  if (!isObject(value)) return null
  if ('unlink' in value) return value.unlink === true && only(value, ['unlink']) ? { unlink: true } : null
  if (!only(value, ['partialMd5', 'nameMd5', 'format', 'fragments', 'chapters', 'pdfPages'])) return null
  const { partialMd5, nameMd5, format } = value
  if (!isMd5(partialMd5) || !isMd5(nameMd5) || !isOneOf(format, FORMATS)) return null
  const fragments = fragmentsOf(value.fragments)
  const chapters = titlesOf(value.chapters)
  if (fragments === undefined || chapters === undefined) return null
  if (value.pdfPages !== undefined && !isInt(value.pdfPages, 1, MAX_PDF_PAGES)) return null
  const pdfPages = format === 'pdf' && typeof value.pdfPages === 'number' ? value.pdfPages : null
  if (format === 'pdf') return { partialMd5, nameMd5, format, fragments: null, pdfPages, chapters: null }
  return { partialMd5, nameMd5, format, fragments, pdfPages: null, chapters }
}

/**
 * The spine map to keep: only one made against the book's chapters as stored, in order, whose every entry is one of
 * them. Otherwise none, and sync works from percentages alone.
 */
function keptFragments(body: LinkBody, titles: readonly string[]): (number | null)[] | null {
  const { fragments, chapters } = body
  if (!fragments || !chapters || chapters.length !== titles.length) return null
  if (chapters.some((title, i) => title !== titles[i])) return null
  return fragments.every((entry) => entry === null || entry < titles.length) ? fragments : null
}

const links = signedInEndpoints<'signed_out' | 'invalid' | 'not_found' | 'failed'>({
  maxBytes: KOREADER_LINK_MAX_BYTES,
})

/**
 * `POST /account/books/<id>/koreader`: links one of the reader's imported books to the file it came from, so
 * KOReader's progress sync finds it, or unlinks it. The book must be the reader's own ready text book, not an
 * article or an audiobook.
 */
export const handleKoreaderLink = (request: Request, id: string) =>
  links.post(
    request,
    {
      log: 'koreader link',
      before: () => (isUuid(id) ? undefined : links.fail(404, 'not_found')),
      parse: parseLinkBody,
    },
    async ({ session, db, input }) => {
      const titles = await importedBookChapters(db, session.userId, id)
      if (!titles) return links.fail(404, 'not_found')
      if ('unlink' in input) {
        await unlinkFile(db, session.userId, id)
        return noStoreJson(200, { linked: false })
      }
      const { partialMd5, nameMd5, format, pdfPages } = input
      const fragments = keptFragments(input, titles)
      const at = await linkFile(db, session.userId, id, { partialMd5, nameMd5, format, fragments, pdfPages })
      return noStoreJson(200, { linked: true, at: at.toISOString() })
    },
  )

/** The KOReader state of one of the reader's books, for its page. */
export async function koreaderState(db: Db, userId: number, bookId: string): Promise<KoreaderState> {
  const [enabled, file] = await Promise.all([hasSyncKey(db, userId), fileFor(db, userId, bookId)])
  return { enabled, linked: file !== null, at: file?.linkedAt.toISOString() ?? null }
}
