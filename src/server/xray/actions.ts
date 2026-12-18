import '@tanstack/react-start/server-only'
import { searchBook } from '~/shared/content/book-search'
import { type AiModelId, type AiProvider, aiModelName, providerOf, XRAY_MODEL } from '~/shared/lib/ai-models'
import { foldText } from '~/shared/lib/search'
import {
  type XrayBuildError,
  type XrayErrorCode,
  type XrayEstimate,
  type XrayMention,
  type XrayState,
  xrayEndpoint,
} from '~/shared/xray/contract'
import { BUILD_CHAPTERS_PER_REQUEST, MENTIONS_MAX, PART_CHARS_MAX } from '~/shared/xray/limits'
import { modelOf, withTargetKey } from '../ai-call.ts'
import { getEndpoint } from '../ai-endpoint/store.ts'
import { canUse } from '../api-keys.ts'
import { type AskTextBook, openAskBook } from '../ask/ask.ts'
import type { BookText, ChapterText, PageText } from '../ask/book-text.ts'
import { CHARS_PER_TOKEN, MAX_BOOK_TOKENS, pageIndexAt } from '../ask/context.ts'
import { requestIp } from '../auth.ts'
import type { Pool } from '../db.ts'
import { take } from '../quota.ts'
import { type Gate, signedInEndpoints } from '../signed-in.ts'
import { getAiModel } from '../users.ts'
import { extractChapter, type XrayTarget } from './extract.ts'
import { knownNames, mergeChapters, namesWithin } from './merge.ts'
import { chapterHash, chapterParts, chapterText } from './parts.ts'
import { type ChapterRow, chapterRows, deleteBookXray, saveChapter } from './store.ts'

const MAX_BODY_BYTES = 4 * 1024

/**
 * The shares of a reader's endpoint's context one part of a chapter and the known names may fill: with a quarter for
 * the answer, what is left holds the prompt.
 */
const ENDPOINT_PART_SHARE = 0.5
const ENDPOINT_NAMES_SHARE = 0.1

/** The most of an entry's names and aliases its mentions are searched for. */
const MENTION_NAMES_MAX = 10

const xrays = signedInEndpoints<XrayErrorCode>({ maxBytes: MAX_BODY_BYTES })
const { fail } = xrays

export interface XrayOptions {
  /** The fetch Claude and GPT are called through, for tests. */
  fetch?: typeof fetch
}

const tokensOf = (chars: number) => Math.ceil(chars / CHARS_PER_TOKEN)

/** What indexes the reader's books: their Ask model's provider's X-Ray model, or their endpoint, when they have one. */
interface Indexer {
  provider: AiProvider
  /** Null when the reader has no key for their provider, or chose their own endpoint and has none saved. */
  target: XrayTarget | null
  model: string
  modelName: string
}

async function indexer(db: Pool, userId: number): Promise<Indexer> {
  const provider = providerOf(await getAiModel(db, userId))
  if (provider === 'compatible') {
    const endpoint = await getEndpoint(db, userId)
    const model = endpoint?.model ?? aiModelName('compatible')
    return { provider, target: endpoint && { provider, endpoint }, model, modelName: model }
  }
  const model = XRAY_MODEL[provider] as AiModelId
  const target = (await canUse(db, userId, provider)) ? { provider, model } : null
  return { provider, target, model, modelName: aiModelName(model) }
}

/** The reader's book and page, as each action reads them. */
interface Place {
  db: Pool
  userId: number
  book: AskTextBook
  pageIndex: number
}

/** The reader's chapter, from 0. */
const chapterAt = (text: BookText, pageIndex: number) => (text.pages[pageIndex] as PageText).chapterIndex

/** A chapter's entries as the merge reads them, with its title. */
const asChapter = (text: BookText, row: ChapterRow) => ({
  chapterIndex: row.chapterIndex,
  chapterTitle: (text.chapters[row.chapterIndex] as ChapterText).title,
  entries: row.entries,
})

/** Whether a row was built from the book's text as it is now: its hash matches, up to the page it stopped at. */
const isCurrent = (text: BookText, row: ChapterRow) =>
  row.chapterIndex < text.chapters.length &&
  row.textHash === chapterHash(text, row.chapterIndex, row.toPage ?? undefined)

/**
 * The index as the reader may see it at their page. A whole-chapter row counts as built while its hash matches the
 * book's text; its entries show only for the chapters before the reader's. A row built up to a page shows while that
 * page is at or before the reader's. The finished chapters with text and no whole row are missing.
 */
function visibleIndex(text: BookText, pageIndex: number, rows: readonly ChapterRow[]) {
  const chapter = chapterAt(text, pageIndex)
  const current = rows.filter((row) => isCurrent(text, row))
  const whole = current.filter((row) => row.toPage === null)
  const partial = current.filter((row) => row.toPage !== null && row.toPage <= pageIndex)
  const built = whole.map((row) => row.chapterIndex)
  const missing: number[] = []
  for (let i = 0; i < chapter; i++) if (!built.includes(i) && chapterText(text, i)) missing.push(i)
  const shown = [...whole.filter((row) => row.chapterIndex < chapter), ...partial]
  const entries = mergeChapters(shown.map((row) => asChapter(text, row)))
  return { chapter, built, missing, shown, entries, upToPage: partial.find((row) => row.chapterIndex === chapter) }
}

async function stateOf(
  { db, userId, book, pageIndex }: Place,
  stopped: XrayState['stopped'] = null,
): Promise<{ status: number; answer: XrayState }> {
  const [rows, who] = await Promise.all([chapterRows(db, userId, book.found.ref), indexer(db, userId)])
  const index = visibleIndex(book.text, pageIndex, rows)
  const chars = index.missing.reduce((n, i) => n + chapterText(book.text, i).length, 0)
  const estimate: XrayEstimate = {
    chapters: index.missing.length,
    tokens: tokensOf(chars),
    provider: who.provider,
    model: who.model,
    modelName: who.modelName,
  }
  const canBuild = who.target !== null
  const { chapter, built, missing, entries, upToPage } = index
  const current = {
    tokens: tokensOf(chapterText(book.text, chapter, pageIndex).length),
    builtTo: upToPage ? (book.text.pages[upToPage.toPage as number] as PageText).label : null,
    upToDate: upToPage?.toPage === pageIndex,
    builtWhole: built.includes(chapter),
  }
  return { status: 200, answer: { entries, built, missing, chapter, estimate, current, canBuild, stopped } }
}

/** The known names sent with a chapter: all of them, or for a reader's endpoint those that fit its share. */
function namesFor(target: XrayTarget, names: string[]): string[] {
  if (target.provider !== 'compatible') return names
  return namesWithin(names, Math.floor(target.endpoint.contextTokens * ENDPOINT_NAMES_SHARE * CHARS_PER_TOKEN))
}

/** The most characters of a chapter one call sends: a reader's endpoint gets parts that fit half its context. */
const partChars = (target: XrayTarget) =>
  target.provider === 'compatible'
    ? Math.min(PART_CHARS_MAX, Math.floor(target.endpoint.contextTokens * ENDPOINT_PART_SHARE * CHARS_PER_TOKEN))
    : PART_CHARS_MAX

interface BuildJob {
  place: Place
  target: XrayTarget
  ip: string | null
  signal: AbortSignal
  fetch: typeof fetch | undefined
}

/** A chapter to build: the whole of it, or (with `toPage`) its pages up to that page index. */
interface Todo {
  chapterIndex: number
  toPage: number | null
}

type BuiltChapter = { row: ChapterRow } | { stopped: NonNullable<XrayState['stopped']> }

/** Builds and stores one chapter under the reader's X-Ray quota, answering its row or why it stopped. */
async function buildChapter(
  job: BuildJob,
  rows: readonly ChapterRow[],
  { chapterIndex, toPage }: Todo,
  apiKey: string | null,
): Promise<BuiltChapter> {
  const { place, target } = job
  const { db, userId, book } = place
  const { found, text } = book
  const to = toPage ?? undefined
  const taken = await take(db, userId, 'xray', {
    ip: job.ip,
    detail: { book: found.slug, chapter: chapterIndex, model: modelOf(target), ...(toPage === null ? {} : { toPage }) },
  })
  if (!taken.ok) return { stopped: { error: 'rate', retryAt: taken.retryAt.toISOString() } }
  const chapter = text.chapters[chapterIndex] as ChapterText
  const before = visibleIndex(text, chapter.firstPage, rows).shown
  const result = await extractChapter(
    {
      target,
      bookTitle: found.title,
      chapterTitle: chapter.title,
      chapterNumber: chapterIndex + 1,
      knownNames: namesFor(target, knownNames(mergeChapters(before.map((row) => asChapter(text, row))))),
      parts: chapterParts(text, chapterIndex, to, partChars(target)),
      signal: job.signal,
    },
    apiKey,
    { fetch: job.fetch },
  )
  if ('error' in result) {
    await taken.settle({ error: result.error, inputTokens: result.inputTokens, outputTokens: result.outputTokens })
    return { stopped: { error: result.error satisfies XrayBuildError, retryAt: null } }
  }
  const row: ChapterRow = {
    chapterIndex,
    toPage,
    textHash: chapterHash(text, chapterIndex, to),
    model: result.model,
    entries: result.entries,
  }
  await saveChapter(db, userId, found.ref, {
    ...row,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
  })
  await taken.settle({ inputTokens: result.inputTokens, outputTokens: result.outputTokens })
  return { row }
}

/**
 * Builds chapters in order, on one decrypted key, each with the names the chapters before it found. Each chapter
 * takes a unit of the reader's X-Ray quota first, recorded as `book.xray_built` and settled with its tokens or its
 * error. It stops at the limit or the first error, keeping what it built, and answers why it stopped, or null when it
 * didn't.
 */
async function build(job: BuildJob, todo: readonly Todo[]): Promise<XrayState['stopped']> {
  const { db, userId, book } = job.place
  let rows = await chapterRows(db, userId, book.found.ref)
  return withTargetKey(db, userId, job.target, async (apiKey) => {
    for (const item of todo) {
      const built = await buildChapter(job, rows, item, apiKey)
      if ('stopped' in built) return built.stopped
      rows = [...rows.filter((row) => row.chapterIndex !== item.chapterIndex), built.row]
    }
    return null
  })
}

/** Whether the book is longer than Ask would ever send, as a check on what one reader's index may cost. */
const tooLong = (text: BookText) =>
  tokensOf(text.pages.reduce((n, page) => n + page.blocks.reduce((m, b) => m + b.length, 0), 0)) > MAX_BOOK_TOKENS

/**
 * The pages up to the reader's an entry is named on: its name and aliases searched as phrases, people and places only
 * where the text capitalises them as the name does, in reading order, at most MENTIONS_MAX. Null when no entry the
 * reader can see has this name or alias.
 */
async function mentionsOf(place: Place, name: string): Promise<XrayMention[] | null> {
  const { book, pageIndex } = place
  const rows = await chapterRows(place.db, place.userId, book.found.ref)
  const folded = foldText(name)
  const entry = visibleIndex(book.text, pageIndex, rows).entries.find((e) =>
    [e.name, ...e.aliases].some((n) => foldText(n) === folded),
  )
  if (!entry) return null
  const content = await book.textBook.content()
  const pageOf = new Map(book.text.pages.map((page, i) => [page.href, i]))
  const hits = new Map<string, XrayMention & { pageIndex: number }>()
  for (const searched of [entry.name, ...entry.aliases].slice(0, MENTION_NAMES_MAX)) {
    const options = { phrase: true, capitals: entry.kind !== 'term', upTo: pageIndex, limit: MENTIONS_MAX }
    for (const hit of searchBook(content, searched, options)) {
      const at = pageOf.get(hit.href)
      if (at === undefined || hits.has(hit.href)) continue
      hits.set(hit.href, {
        href: hit.href,
        label: (book.text.pages[at] as PageText).label,
        snippet: hit.snippet,
        pageIndex: at,
      })
    }
  }
  return [...hits.values()]
    .sort((a, b) => a.pageIndex - b.pageIndex)
    .slice(0, MENTIONS_MAX)
    .map(({ pageIndex: _, ...mention }) => mention)
}

/**
 * What one build request builds: the next missing chapters, up to BUILD_CHAPTERS_PER_REQUEST; or, with `scope:
 * 'current'`, the reader's chapter up to their page, unless it has no text up to there or is built whole.
 */
function chaptersToBuild(
  text: BookText,
  pageIndex: number,
  rows: readonly ChapterRow[],
  scope: 'current' | undefined,
): Todo[] {
  if (scope !== 'current')
    return visibleIndex(text, pageIndex, rows)
      .missing.slice(0, BUILD_CHAPTERS_PER_REQUEST)
      .map((chapterIndex) => ({ chapterIndex, toPage: null }))
  const chapter = chapterAt(text, pageIndex)
  if (!chapterText(text, chapter, pageIndex) || visibleIndex(text, pageIndex, rows).built.includes(chapter)) return []
  return [{ chapterIndex: chapter, toPage: pageIndex }]
}

async function openedBook({ session, db }: Gate, slug: string) {
  return (await openAskBook(db, session.userId, slug)) ?? fail(404, 'not_found')
}

/**
 * The X-Ray endpoint for one book. `view` answers the index up to the reader's page. `build` builds up to three missing
 * chapters, or with `scope: 'current'` the reader's chapter up to their page, and answers the same. `mentions` answers
 * where an entry is named up to the page, and `delete` deletes the book's index.
 */
export const handleXray = (request: Request, slug: string, options: XrayOptions = {}) =>
  xrays.serve(
    xrayEndpoint(slug),
    request,
    { log: 'xray', before: (gate) => openedBook(gate, slug) },
    async ({ session, db, pre, input }) => {
      const pageIndex = pageIndexAt(pre.text, input.position)
      if (pageIndex === null) return fail(400, 'invalid')
      const place: Place = { db, userId: session.userId, book: pre, pageIndex }
      switch (input.action) {
        case 'view':
          return stateOf(place)
        case 'delete':
          await deleteBookXray(db, session.userId, pre.found.ref)
          return stateOf(place)
        case 'mentions': {
          const mentions = await mentionsOf(place, input.name)
          return mentions ? { status: 200, answer: { mentions } } : fail(404, 'not_found')
        }
        case 'build': {
          const who = await indexer(db, session.userId)
          if (!who.target) return fail(409, 'no_key')
          if (tooLong(pre.text)) return fail(413, 'too_long')
          const rows = await chapterRows(db, session.userId, pre.found.ref)
          const todo = chaptersToBuild(pre.text, pageIndex, rows, input.scope)
          const stopped = todo.length
            ? await build(
                { place, target: who.target, ip: requestIp(request), signal: request.signal, fetch: options.fetch },
                todo,
              )
            : null
          return stateOf(place, stopped)
        }
      }
    },
  )
