import '@tanstack/react-start/server-only'
import { type CoverSource, privateCoverImage } from '../../shared/content/private-book.ts'
import type { FilledField } from '../../shared/import/details.ts'
import { checkCoverImage } from '../../shared/import/image.ts'
import { MAX_COVER_BYTES } from '../../shared/import/limits.ts'
import { isObject, isOneOf } from '../../shared/lib/json-shape.ts'
import { isUuid } from '../../shared/uuid.ts'
import { parsePairForm } from '../audiobooks/pair-input.ts'
import { pairAudiobook, rematch, saveChapterMap, unpairAudiobook } from '../audiobooks/pairing.ts'
import { postTranscript, TRANSCRIPT_INTENTS } from '../audiobooks/transcript-form.ts'
import { recordEvent } from '../audit.ts'
import { noStoreJson, requestIp, seeOther, sessionForRequest } from '../auth.ts'
import { type Db, getDb, isDatabaseConfigured } from '../db.ts'
import { handOff, pickUp } from '../handoffs.ts'
import { readBytesBody } from '../json-body.ts'
import type { OutboundProblem, SiteOptions } from '../outbound.ts'
import { take } from '../quota.ts'
import { logError } from '../redact.ts'
import { signedInEndpoints, signedInForm } from '../signed-in.ts'
import { findByIsbn } from './auto.ts'
import { googleCover, searchIsbn, volumeById } from './google-books.ts'
import { type ApplyInput, parseApply, parseDetailsForm, parseLookup } from './input.ts'
import { cover as fetchCover, search, thumbUrl, work } from './open-library.ts'
import type { OpenLibraryMatch } from './open-library-parse.ts'
import {
  type AppliedMatch,
  applyMatch,
  type CoverProblem,
  fetchedCover,
  fillMissing,
  isReadyBook,
  newCover,
  readCover,
  readMissing,
  removeCover,
  saveDetails,
  setCover,
} from './store.ts'

export type DetailsErrorCode = 'signed_out' | 'not_found' | 'invalid' | 'image' | 'rate' | 'busy' | 'unavailable'

const LOOKUP_BODY_BYTES = 2 * 1024

const details = signedInEndpoints<DetailsErrorCode>({
  maxBytes: LOOKUP_BODY_BYTES,
  codes: { signedOut: 'signed_out', invalid: 'invalid', notFound: 'not_found', failed: 'unavailable' },
})
const { fail } = details
const notFound = () => fail(404, 'not_found')

const UPLOAD_SOURCES: readonly CoverSource[] = ['epub', 'zip', 'pdf', 'audio', 'fb2', 'mobi', 'upload']

export const handleCoverUpload = (request: Request, id: string) =>
  details.post(
    request,
    {
      log: 'book cover upload',
      signedOut: 404,
      body: 'none',
      before: () => {
        if (!isUuid(id)) return notFound()
        const source = new URL(request.url).searchParams.get('source') ?? 'upload'
        return isOneOf(source, UPLOAD_SOURCES) ? source : fail(400, 'invalid')
      },
    },
    async ({ session, db, pre: source }) => {
      const body = await readBytesBody(request, MAX_COVER_BYTES, ['image/jpeg', 'image/png'])
      if (!body.ok) {
        if (body.reason === 'content-type') return fail(415, 'image', { problem: 'type' })
        if (body.reason === 'too-large') return fail(413, 'image', { problem: 'large' })
        return fail(400, 'image', { problem: 'type' })
      }
      const checked = checkCoverImage(body.bytes)
      if (!checked.ok) return fail(400, 'image', { problem: checked.problem })
      const cover = newCover(body.bytes, checked.info, source)
      if ((await setCover(db, session.userId, id, cover)) === 'missing') return notFound()
      await recordEvent(db, 'book.cover_changed', {
        userId: session.userId,
        ip: requestIp(request),
        detail: { bookId: id, source },
      })
      const image = privateCoverImage(id, { ...checked.info, sha256: cover.sha256, source })
      return noStoreJson(200, { cover: { ...image, source } })
    },
  )

export const COVER_HEADERS = {
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; sandbox",
  'cross-origin-resource-policy': 'same-origin',
  'cache-control': 'private, no-store',
} as const

export const imageText = (status: number, text: string) =>
  new Response(text, { status, headers: { 'content-type': 'text/plain', ...COVER_HEADERS } })

const coverNotFound = () => imageText(404, 'Not found')

export async function handleCoverGet(request: Request, id: string): Promise<Response> {
  if (!isUuid(id) || !isDatabaseConfigured()) return coverNotFound()
  const session = await sessionForRequest(request)
  if (!session) return coverNotFound()
  try {
    const cover = await readCover(getDb(), session.userId, id)
    if (!cover) return coverNotFound()
    return new Response(new Uint8Array(cover.bytes), {
      headers: { 'content-type': cover.mediaType, 'content-length': String(cover.bytes.length), ...COVER_HEADERS },
    })
  } catch (error) {
    logError('book cover read', error)
    return imageText(503, 'Unavailable')
  }
}

const PAIR_ERRORS = { missing: 'missing', not_ebook: 'not-ebook', taken: 'taken' } as const

export function handleBookForm(request: Request, id: string): Promise<Response> {
  const page = `/account/books/${id}`
  const back = (query: string) => seeOther(`${page}?${query}`)
  const before = () =>
    isUuid(id) ? undefined : new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } })
  return signedInForm(request, { log: 'book details form', next: page, before }, async ({ session, db, form }) => {
    const audit = { userId: session.userId, ip: requestIp(request) }
    const intent = form.get('intent')
    if (isOneOf(intent, TRANSCRIPT_INTENTS)) return back(await postTranscript(db, audit, id, intent, form))
    if (intent === 'pair' || intent === 'unpair' || intent === 'chapter-map' || intent === 'rematch') {
      const pair = parsePairForm(form)
      if ('problem' in pair) return back(`error=${pair.problem}`)
      if (pair.intent === 'chapter-map') {
        const saved = await saveChapterMap(db, session.userId, id, pair.map)
        return back(saved === 'ok' ? 'status=chapters-saved' : `error=${saved}`)
      }
      if (pair.intent === 'rematch')
        return back((await rematch(db, session.userId, id)) === 'ok' ? 'status=chapters-saved' : 'error=missing')
      if (pair.intent === 'unpair') {
        if (!(await unpairAudiobook(db, session.userId, id))) return back('error=missing')
        await recordEvent(db, 'book.paired', { ...audit, detail: { bookId: id, ebookId: null } })
        return back('status=unpaired')
      }
      const paired = await pairAudiobook(db, session.userId, id, pair.ebook)
      if (paired !== 'ok') return back(`error=${PAIR_ERRORS[paired]}`)
      await recordEvent(db, 'book.paired', { ...audit, detail: { bookId: id, ebookId: pair.ebook } })
      return back('status=paired')
    }
    const input = parseDetailsForm(form)
    if ('problem' in input) return back(`error=${input.problem}`)
    if (input.intent === 'remove-cover') {
      if (!(await removeCover(db, session.userId, id))) return back('error=missing')
      await recordEvent(db, 'book.cover_changed', { ...audit, detail: { bookId: id, source: 'generated' } })
      return back('status=cover-removed')
    }
    const saved = await saveDetails(db, session.userId, id, {
      title: input.title,
      author: input.author,
      ...input.details,
      ...(input.language === undefined ? {} : { language: input.language }),
      ...(input.textDirection === undefined ? {} : { textDirection: input.textDirection }),
      ...(input.vertical === undefined ? {} : { vertical: input.vertical }),
    })
    if (saved === 'missing') return back('error=missing')
    if (saved.changed.length)
      await recordEvent(db, 'book.details_changed', { ...audit, detail: { bookId: id, fields: saved.changed } })
    return back('status=saved')
  })
}

/**
 * Keeps the reader's newest search, for an hour, so Apply can save the ISBN searched by and the year Open Library gave
 * the chosen work: Apply sends only the work. Kept in Postgres (`handoffs.ts`), so Apply finds it whichever app process
 * it reaches.
 */
async function rememberSearch(db: Db, userId: number, isbn: string | null, matches: readonly OpenLibraryMatch[]) {
  await handOff(db, userId, 'book-search', { isbn, years: matches.map((m) => [m.work, m.year]) })
}

/** The ISBN and year the reader's newest search gave `work`, or nulls when it didn't find it or has run out. */
async function recentFacts(
  db: Db,
  userId: number,
  work: string,
): Promise<{ isbn: string | null; year: number | null }> {
  const recent = await pickUp(db, userId, 'book-search', null)
  if (!isObject(recent) || !Array.isArray(recent.years)) return { isbn: null, year: null }
  const found = recent.years.find((pair): pair is unknown[] => Array.isArray(pair) && pair[0] === work)
  if (!found) return { isbn: null, year: null }
  const [, year] = found
  return {
    isbn: typeof recent.isbn === 'string' ? recent.isbn : null,
    year: typeof year === 'number' && Number.isInteger(year) ? year : null,
  }
}

const lookupFailure = (problem: OutboundProblem) => (problem === 'busy' ? fail(503, 'busy') : fail(502, 'unavailable'))

function parseLookupBody(value: unknown) {
  if (!isObject(value)) return null
  const { book, ...fields } = value
  return typeof book === 'string' && isUuid(book) ? { book, fields } : notFound()
}

export const handleLookup = (request: Request, options: SiteOptions = {}) =>
  details.post(request, { log: 'book lookup', parse: parseLookupBody }, async ({ session, db, input }) => {
    const { book, fields } = input
    const { userId } = session
    if (!(await isReadyBook(db, userId, book))) return notFound()
    const query = parseLookup(fields)
    if (!query) return fail(400, 'invalid')
    const taken = await take(db, userId, 'book-lookup', {
      ip: requestIp(request),
      detail: { bookId: book, kind: 'search', by: query.by },
    })
    if (!taken.ok) return fail(429, 'rate', { retryAt: taken.retryAt.toISOString() })
    const [openLibrary, google] = await Promise.all([
      search(query, options),
      query.by === 'isbn' ? searchIsbn(query.isbn, options) : null,
    ])
    const works = openLibrary.ok ? openLibrary.value : []
    const volumes = google?.ok ? google.value : []
    const problem = [openLibrary, google].find((answer) => answer?.ok === false)?.problem
    /**
     * One site's matches are worth giving without the other's. With none, a site that failed may have had the book, so
     * the search fails rather than say there are no matches.
     */
    if (problem && !works.length && !volumes.length) {
      await taken.settle({ problem })
      return lookupFailure(problem)
    }
    const matches = [
      ...works.map((match) => ({
        source: 'open-library',
        ...match,
        thumb: match.coverId ? thumbUrl(match.coverId) : null,
      })),
      ...volumes.map(({ volume, title, author, year, thumb }) => ({
        source: 'google-books',
        volume,
        title,
        author,
        year,
        thumb,
      })),
    ]
    await taken.settle({ matches: matches.length, ...(problem ? { problem } : {}) })
    await rememberSearch(db, userId, query.by === 'isbn' ? query.isbn : null, works)
    return noStoreJson(200, { matches })
  })

/** What a chosen match gives the book, with the problem that kept back its description or its cover. */
interface ChosenMatch {
  match: AppliedMatch
  problem: OutboundProblem | null
  coverProblem: CoverProblem | undefined
}

async function openLibraryMatch(
  db: Db,
  userId: number,
  input: Extract<ApplyInput, { source: 'open-library' }>,
  options: SiteOptions,
): Promise<ChosenMatch> {
  const described = input.useDescription ? await work(input.work, options) : null
  const pictured = input.useCover && input.coverId !== null ? await fetchCover(input.coverId, options) : null
  const { cover, coverProblem } = fetchedCover(pictured, 'open-library')
  const facts = await recentFacts(db, userId, input.work)
  return {
    match: {
      work: input.work,
      description: described?.ok ? described.value.description : null,
      isbn: facts.isbn,
      publishedYear: facts.year,
      cover,
    },
    problem: described?.ok === false ? described.problem : null,
    coverProblem,
  }
}

async function googleBooksMatch(
  input: Extract<ApplyInput, { source: 'google-books' }>,
  options: SiteOptions,
): Promise<ChosenMatch> {
  const found = await volumeById(input.volume, options)
  if (!found.ok) return { match: { work: null }, problem: found.problem, coverProblem: undefined }
  const { description, year, isbns, thumb } = found.value
  const pictured = input.useCover && thumb ? await googleCover(thumb, options) : null
  const { cover, coverProblem } = fetchedCover(pictured, 'google-books')
  return {
    match: {
      work: null,
      description: input.useDescription ? description : null,
      isbn: isbns[0] ?? null,
      publishedYear: year,
      cover,
    },
    problem: null,
    coverProblem,
  }
}

export const handleApply = (request: Request, id: string, options: SiteOptions = {}) =>
  details.post(
    request,
    {
      log: 'book apply match',
      before: () => (isUuid(id) ? undefined : notFound()),
      parse: parseApply,
    },
    async ({ session, db, input }) => {
      const { userId } = session
      const { source } = input
      if (!(await isReadyBook(db, userId, id))) return notFound()
      const ip = requestIp(request)
      const taken = await take(db, userId, 'book-lookup', { ip, detail: { bookId: id, kind: 'apply' } })
      if (!taken.ok) return fail(429, 'rate', { retryAt: taken.retryAt.toISOString() })

      const chosen =
        input.source === 'open-library'
          ? await openLibraryMatch(db, userId, input, options)
          : await googleBooksMatch(input, options)
      const { match, coverProblem } = chosen
      const cover = match.cover ?? null

      const audit = { userId, ip }
      if (chosen.problem && !cover) {
        await taken.settle({ problem: chosen.problem })
        return lookupFailure(chosen.problem)
      }
      const applied = await applyMatch(db, userId, id, match)
      if (applied === 'missing') return notFound()
      const { changed } = applied
      const problem = coverProblem ?? chosen.problem
      await taken.settle({
        cover: changed.cover,
        description: changed.description,
        ...(problem ? { problem } : {}),
      })
      const fields = [changed.description && 'description', changed.isbn && 'isbn', changed.year && 'publishedYear']
      const named = fields.filter((f): f is string => typeof f === 'string')
      if (named.length)
        await recordEvent(db, 'book.details_changed', { ...audit, detail: { bookId: id, fields: named } })
      if (changed.cover) await recordEvent(db, 'book.cover_changed', { ...audit, detail: { bookId: id, source } })
      const image = cover && privateCoverImage(id, { ...cover.info, sha256: cover.sha256, source })
      return noStoreJson(200, {
        changed,
        cover: image ? { ...image, source } : null,
        ...(coverProblem ? { coverProblem } : {}),
      })
    },
  )

const NOTHING_FILLED: Record<FilledField, boolean> = { cover: false, description: false, year: false }

/**
 * Looks a saved book's ISBN up and fills in the cover, description and year it lacks; the importer asks once a book is
 * saved. A site that is busy or down is answered 200 with nothing changed and the `problem`, as the book is imported
 * either way.
 */
export const handleFillDetails = (request: Request, id: string, options: SiteOptions = {}) =>
  details.post(
    request,
    { log: 'book fill details', body: 'none', before: () => (isUuid(id) ? undefined : notFound()) },
    async ({ session, db }) => {
      const { userId } = session
      const book = await readMissing(db, userId, id)
      if (!book) return notFound()
      const { isbn, missing } = book
      if (!isbn || !missing.length) return noStoreJson(200, { changed: NOTHING_FILLED })
      const ip = requestIp(request)
      const taken = await take(db, userId, 'book-lookup', { ip, detail: { bookId: id, kind: 'fill' } })
      if (!taken.ok) return fail(429, 'rate', { retryAt: taken.retryAt.toISOString() })

      const { found, problem } = await findByIsbn(isbn, missing, options)
      const filled = found ? await fillMissing(db, userId, id, found) : { changed: NOTHING_FILLED }
      if (filled === 'missing') return notFound()
      const { changed } = filled
      const outcome = problem ? { problem } : {}
      await taken.settle({ ...changed, ...outcome })

      const audit = { userId, ip }
      const fields = [changed.description && 'description', changed.year && 'publishedYear'].filter(Boolean)
      if (fields.length) await recordEvent(db, 'book.details_changed', { ...audit, detail: { bookId: id, fields } })
      if (found && changed.cover)
        await recordEvent(db, 'book.cover_changed', { ...audit, detail: { bookId: id, source: found.source } })
      return noStoreJson(200, { changed, ...(found ? { source: found.source } : {}), ...outcome })
    },
  )
