import '@tanstack/react-start/server-only'
import { type CoverSource, type LookupSource, privateCoverImage } from '../../shared/content/private-book.ts'
import type { FilledField } from '../../shared/import/details.ts'
import { checkCoverImage } from '../../shared/import/image.ts'
import { MAX_COVER_BYTES } from '../../shared/import/limits.ts'
import { lookupTitle } from '../../shared/import/same-book.ts'
import { isObject, isOneOf } from '../../shared/lib/json-shape.ts'
import { isUuid } from '../../shared/uuid.ts'
import { parsePairForm } from '../audiobooks/pair-input.ts'
import { pairAudiobook, rematch, saveChapterMap, unpairAudiobook } from '../audiobooks/pairing.ts'
import { postTranscript, TRANSCRIPT_INTENTS } from '../audiobooks/transcript-form.ts'
import { recordEvent } from '../audit.ts'
import { noStoreJson, requestIp, seeOther, sessionForRequest } from '../auth.ts'
import { type Db, getDb, isDatabaseConfigured, type Pool } from '../db.ts'
import { handOff, pickUp } from '../handoffs.ts'
import { readBytesBody } from '../json-body.ts'
import type { Fetched, OutboundProblem, SiteOptions } from '../outbound.ts'
import { take } from '../quota.ts'
import { logError } from '../redact.ts'
import { signedInEndpoints, signedInForm } from '../signed-in.ts'
import { findByIsbn, type IsbnLookup } from './auto.ts'
import { findByTitle } from './by-title.ts'
import { googleCover, searchIsbn, searchTitle, volumeById } from './google-books.ts'
import { type ApplyInput, type LookupQuery, parseApply, parseDetailsForm, parseLookup } from './input.ts'
import { applyOffer, bookToLookUp, dismissOffer, offerCover, saveOffer } from './offers.ts'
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

/** Serves a picture kept with one of the reader's books to that reader alone, and a 404 to anyone else. */
async function serveCover(request: Request, id: string, read: typeof readCover): Promise<Response> {
  if (!isUuid(id) || !isDatabaseConfigured()) return coverNotFound()
  const session = await sessionForRequest(request)
  if (!session) return coverNotFound()
  try {
    const cover = await read(getDb(), session.userId, id)
    if (!cover) return coverNotFound()
    return new Response(new Uint8Array(cover.bytes), {
      headers: { 'content-type': cover.mediaType, 'content-length': String(cover.bytes.length), ...COVER_HEADERS },
    })
  } catch (error) {
    logError('book cover read', error)
    return imageText(503, 'Unavailable')
  }
}

export const handleCoverGet = (request: Request, id: string) => serveCover(request, id, readCover)

/** The cover of the match offered for a book, until the reader answers the offer. */
export const handleOfferCover = (request: Request, id: string) => serveCover(request, id, offerCover)

const PAIR_ERRORS = { missing: 'missing', not_ebook: 'not-ebook', taken: 'taken' } as const
const PAIR_INTENTS = ['pair', 'unpair', 'chapter-map', 'rematch'] as const
const OFFER_INTENTS = ['use-offer', 'dismiss-offer'] as const

interface FormAudit {
  userId: number
  ip: string | null
}

/** Handles audiobook pairing, unpairing and chapter-map forms, returning the redirect query string. */
async function postPairing(db: Pool, audit: FormAudit, id: string, form: FormData): Promise<string> {
  const pair = parsePairForm(form)
  if ('problem' in pair) return `error=${pair.problem}`
  if (pair.intent === 'chapter-map') {
    const saved = await saveChapterMap(db, audit.userId, id, pair.map)
    return saved === 'ok' ? 'status=chapters-saved' : `error=${saved}`
  }
  if (pair.intent === 'rematch')
    return (await rematch(db, audit.userId, id)) === 'ok' ? 'status=chapters-saved' : 'error=missing'
  if (pair.intent === 'unpair') {
    if (!(await unpairAudiobook(db, audit.userId, id))) return 'error=missing'
    await recordEvent(db, 'book.paired', { ...audit, detail: { bookId: id, ebookId: null } })
    return 'status=unpaired'
  }
  const paired = await pairAudiobook(db, audit.userId, id, pair.ebook)
  if (paired !== 'ok') return `error=${PAIR_ERRORS[paired]}`
  await recordEvent(db, 'book.paired', { ...audit, detail: { bookId: id, ebookId: pair.ebook } })
  return 'status=paired'
}

/** Handles accepting or dismissing a title-lookup offer, returning the redirect query string. */
async function postOffer(
  db: Pool,
  audit: FormAudit,
  id: string,
  intent: (typeof OFFER_INTENTS)[number],
): Promise<string> {
  if (intent === 'dismiss-offer') {
    const dismissed = await dismissOffer(db, audit.userId, id)
    return dismissed === 'ok' ? 'status=offer-dismissed' : 'error=offer-gone'
  }
  const used = await applyOffer(db, audit.userId, id)
  if (used === 'gone') return 'error=offer-gone'
  await recordChanges(db, audit, id, used.changed, used.source)
  return 'status=offer-used'
}

/** Handles editing a book's metadata or removing its cover, returning the redirect query string. */
async function postDetails(db: Pool, audit: FormAudit, id: string, form: FormData): Promise<string> {
  const input = parseDetailsForm(form)
  if ('problem' in input) return `error=${input.problem}`
  if (input.intent === 'remove-cover') {
    if (!(await removeCover(db, audit.userId, id))) return 'error=missing'
    await recordEvent(db, 'book.cover_changed', { ...audit, detail: { bookId: id, source: 'generated' } })
    return 'status=cover-removed'
  }
  const { title, author, details, language, textDirection, vertical } = input
  const saved = await saveDetails(db, audit.userId, id, {
    title,
    author,
    ...details,
    language,
    textDirection,
    vertical,
  })
  if (saved === 'missing') return 'error=missing'
  if (saved.changed.length)
    await recordEvent(db, 'book.details_changed', { ...audit, detail: { bookId: id, fields: saved.changed } })
  return 'status=saved'
}

export function handleBookForm(request: Request, id: string): Promise<Response> {
  const page = `/account/books/${id}`
  const back = (query: string) => seeOther(`${page}?${query}`)
  const before = () =>
    isUuid(id) ? undefined : new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } })
  return signedInForm(request, { log: 'book details form', next: page, before }, async ({ session, db, form }) => {
    const audit: FormAudit = { userId: session.userId, ip: requestIp(request) }
    const intent = form.get('intent')
    if (isOneOf(intent, TRANSCRIPT_INTENTS)) return back(await postTranscript(db, audit, id, intent, form))
    if (isOneOf(intent, PAIR_INTENTS)) return back(await postPairing(db, audit, id, form))
    if (isOneOf(intent, OFFER_INTENTS)) {
      const query = await postOffer(db, audit, id, intent)
      /** My books lists the offers of several books, so an answer given there goes back to the rest. */
      return form.get('from') === 'books' ? seeOther(`/account/books?${query}`) : back(query)
    }
    return back(await postDetails(db, audit, id, form))
  })
}

/**
 * Keeps the reader's newest search, for an hour, so Apply can save the ISBN searched by and the year, series and
 * publisher Open Library gave the chosen work: Apply sends only the work. Kept in Postgres (`handoffs.ts`), so Apply
 * finds it whichever app process it reaches. A title names no edition, so only a search by ISBN keeps publishers, each
 * from the edition that carries it.
 */
async function rememberSearch(db: Db, userId: number, isbn: string | null, matches: readonly OpenLibraryMatch[]) {
  await handOff(db, userId, 'book-search', {
    isbn,
    years: matches.map((match) => [match.work, match.year]),
    series: matches.filter((match) => match.series).map((match) => [match.work, match.series, match.seriesNumber]),
    publishers: matches
      .filter(({ edition }) => isbn && edition?.publisher && edition.isbns.includes(isbn))
      .map((match) => [match.work, match.edition?.publisher]),
  })
}

/** The reader's newest search, or null when there is none or it has run out. */
async function recentSearch(db: Db, userId: number) {
  const recent = await pickUp(db, userId, 'book-search', null)
  if (!isObject(recent)) return null
  return { ...recent, isbn: typeof recent.isbn === 'string' ? recent.isbn : null }
}

/** What a search kept of `work` in one of its lists, after the work itself; empty when the list doesn't have it. */
function keptOf(list: unknown, work: string): unknown[] {
  const rows: unknown[] = Array.isArray(list) ? list : []
  const found = rows.find((row): row is unknown[] => Array.isArray(row) && row[0] === work)
  return found?.slice(1) ?? []
}

/**
 * What the reader's newest search gave `work`, each null when it didn't find it, has run out, or was kept by a release
 * that didn't keep it yet.
 */
async function recentFacts(db: Db, userId: number, work: string) {
  const recent: Record<string, unknown> = (await recentSearch(db, userId)) ?? {}
  const [year] = keptOf(recent.years, work)
  const [series, seriesNumber] = keptOf(recent.series, work)
  const [publisher] = keptOf(recent.publishers, work)
  return {
    isbn: keptOf(recent.years, work).length && typeof recent.isbn === 'string' ? recent.isbn : null,
    publishedYear: typeof year === 'number' && Number.isInteger(year) ? year : null,
    series: typeof series === 'string' ? series : null,
    seriesNumber: typeof seriesNumber === 'number' ? seriesNumber : null,
    publisher: typeof publisher === 'string' ? publisher : null,
  }
}

const lookupFailure = (problem: OutboundProblem) => (problem === 'busy' ? fail(503, 'busy') : fail(502, 'unavailable'))

function parseLookupBody(value: unknown) {
  if (!isObject(value)) return null
  const { book, ...fields } = value
  return typeof book === 'string' && isUuid(book) ? { book, fields } : notFound()
}

/**
 * Asks a site by title, and once more without the title's subtitle and notes when it finds nothing, as a site may know
 * "Sapiens" and not "Sapiens: A Brief History of Humankind".
 */
async function askByTitle<A extends Fetched<unknown[]> | null>(
  title: string,
  ask: (title: string) => Promise<A>,
): Promise<A> {
  const answer = await ask(title)
  const shorter = lookupTitle(title)
  return answer?.ok && !answer.value.length && shorter !== title ? ask(shorter) : answer
}

/** A reader's search, on Open Library and, when the operator set its key, on Google Books. */
const askSites = (query: LookupQuery, options: SiteOptions) =>
  query.by === 'isbn'
    ? ([search(query, options), searchIsbn(query.isbn, options)] as const)
    : ([
        askByTitle(query.title, (title) => search({ ...query, title }, options)),
        askByTitle(query.title, (title) => searchTitle(title, query.author, options)),
      ] as const)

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
    const [openLibrary, google] = await Promise.all(askSites(query, options))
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
      ...works.map(({ work, title, author, year, coverId }) => ({
        source: 'open-library',
        work,
        title,
        author,
        year,
        coverId,
        thumb: coverId ? thumbUrl(coverId) : null,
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
      ...facts,
      cover,
    },
    problem: described?.ok === false ? described.problem : null,
    coverProblem,
  }
}

/**
 * A volume's ISBN and publisher are its edition's, which the reader may not have when the newest search was by title. Its
 * publisher is taken only from a volume that carries the ISBN searched by.
 */
async function googleBooksMatch(
  db: Db,
  userId: number,
  input: Extract<ApplyInput, { source: 'google-books' }>,
  options: SiteOptions,
): Promise<ChosenMatch> {
  const found = await volumeById(input.volume, options)
  if (!found.ok) return { match: { work: null }, problem: found.problem, coverProblem: undefined }
  const { description, year, isbns, thumb, publisher } = found.value
  const recent = await recentSearch(db, userId)
  const byTitle = recent !== null && recent.isbn === null
  const pictured = input.useCover && thumb ? await googleCover(thumb, options) : null
  const { cover, coverProblem } = fetchedCover(pictured, 'google-books')
  return {
    match: {
      work: null,
      description: input.useDescription ? description : null,
      isbn: byTitle ? null : (isbns[0] ?? null),
      publishedYear: year,
      publisher: recent?.isbn && isbns.includes(recent.isbn) ? publisher : null,
      cover,
    },
    problem: null,
    coverProblem,
  }
}

/** A match's changes, by the name the activity log gives each of them, as `saveDetails` names them. */
const CHANGED_NAMES = [
  ['description', 'description'],
  ['isbn', 'isbn'],
  ['year', 'publishedYear'],
  ['publisher', 'publisher'],
  ['series', 'series'],
] as const

/** Records which details of a book a site's match changed, and its cover's new source. */
async function recordChanges(
  db: Db,
  audit: { userId: number; ip: string | null },
  bookId: string,
  changed: Partial<Record<(typeof CHANGED_NAMES)[number][0] | 'cover', boolean>>,
  source: LookupSource,
): Promise<void> {
  const fields = CHANGED_NAMES.filter(([field]) => changed[field]).map(([, name]) => name)
  if (fields.length) await recordEvent(db, 'book.details_changed', { ...audit, detail: { bookId, fields } })
  if (changed.cover) await recordEvent(db, 'book.cover_changed', { ...audit, detail: { bookId, source } })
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
          : await googleBooksMatch(db, userId, input, options)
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
      await recordChanges(db, audit, id, changed, source)
      const image = cover && privateCoverImage(id, { ...cover.info, sha256: cover.sha256, source })
      return noStoreJson(200, {
        changed,
        cover: image ? { ...image, source } : null,
        ...(coverProblem ? { coverProblem } : {}),
      })
    },
  )

/**
 * How long the sites have together to answer for one book. The importer stops waiting before that, but what is found
 * after is still kept.
 */
const FILL_TIMEOUT_MS = 45_000

/** The lookup of a book that has no ISBN. */
const NO_ISBN: IsbnLookup = { found: null, known: false, problem: null }

const NOTHING_FILLED: Record<FilledField, boolean> = {
  cover: false,
  description: false,
  year: false,
  publisher: false,
  series: false,
}

/**
 * Looks a book up by its title and author, and keeps a match for the reader to confirm. Whether it may be is read again
 * before each site is asked, so none is once the reader has turned it off or deleted the book. The book is imported and
 * filled in already, so an error here is logged and no more.
 */
async function offerByTitle(
  db: Db,
  userId: number,
  bookId: string,
  missing: readonly FilledField[],
  options: SiteOptions,
): Promise<{ offered: boolean; problem: OutboundProblem | null }> {
  try {
    const { offer, problem } = await findByTitle(() => bookToLookUp(db, userId, bookId), missing, options)
    return { offered: offer !== null && (await saveOffer(db, userId, bookId, offer)), problem }
  } catch (error) {
    logError('book lookup by title', error)
    return { offered: false, problem: null }
  }
}

/**
 * Looks a saved book's ISBN up and fills in the cover, description, year, publisher and series it lacks; the importer
 * asks once a book is saved. A site that is busy or down is answered 200 with nothing changed and the `problem`, as the
 * book is imported either way.
 *
 * A book with no ISBN, or one no site knows, is looked up by title and author when the reader turned that on and it lacks
 * a cover or a description: a match is `offered`, and changes nothing until the reader says yes.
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
      const byTitle =
        (missing.includes('cover') || missing.includes('description')) && (await bookToLookUp(db, userId, id)) !== null
      if (!missing.length || (!isbn && !byTitle)) return noStoreJson(200, { changed: NOTHING_FILLED, offered: false })
      const ip = requestIp(request)
      const taken = await take(db, userId, 'book-lookup', { ip, detail: { bookId: id, kind: 'fill' } })
      if (!taken.ok) return fail(429, 'rate', { retryAt: taken.retryAt.toISOString() })

      const timed = { ...options, signal: AbortSignal.timeout(FILL_TIMEOUT_MS) }
      const { found, known, problem: isbnProblem } = isbn ? await findByIsbn(isbn, missing, timed) : NO_ISBN
      const filled = found ? await fillMissing(db, userId, id, found) : { changed: NOTHING_FILLED }
      if (filled === 'missing') return notFound()
      const { changed } = filled
      if (found) await recordChanges(db, { userId, ip }, id, changed, found.source)

      /** Not for an ISBN a site failed to answer for: it may be known, and then names the book better than its title. */
      const titled =
        byTitle && !known && !isbnProblem
          ? await offerByTitle(db, userId, id, missing, timed)
          : { offered: false, problem: null }
      const problem = isbnProblem ?? titled.problem
      const outcome = { offered: titled.offered, ...(problem ? { problem } : {}) }
      await taken.settle({ ...changed, ...outcome })
      return noStoreJson(200, { changed, ...(found ? { source: found.source } : {}), ...outcome })
    },
  )
