import '@tanstack/react-start/server-only'
import { fromStored } from '~/shared/content/position'
import {
  type NoteAiAnswer,
  type NoteAiBody,
  type NoteAiErrorCode,
  type NoteAiRefusal,
  noteAi,
} from '~/shared/notes/ai-contract'
import type { NotePage } from '~/shared/notes/format'
import { NOTE_AI_MAX_BYTES } from '~/shared/notes/limits'
import { isUuid } from '../../shared/uuid.ts'
import { modelOf, readerAiTarget, withTargetKey } from '../ai-call.ts'
import { requestIp } from '../auth.ts'
import type { Pool } from '../db.ts'
import { takePace } from '../pace.ts'
import { take } from '../quota.ts'
import { type Answered, signedInEndpoints } from '../signed-in.ts'
import {
  askNote,
  type NoteAiError,
  type NoteAiOptions,
  type NoteAiResult,
  type NoteAiTarget,
  noteCards,
  readPage,
  summariseNote,
} from './ai.ts'
import { linkOf } from './page.ts'
import { pageImage } from './page-image.ts'
import {
  dropOwnText,
  pageTexts,
  pageTextView,
  type StoredPageText,
  saveOwnText,
  savePageText,
  storedPage,
} from './page-texts.ts'
import { getNote, type NoteRow } from './store.ts'

const noteAis = signedInEndpoints<NoteAiErrorCode, NoteAiRefusal>({ maxBytes: NOTE_AI_MAX_BYTES })
const { fail } = noteAis

export interface NoteAiHandlerOptions {
  /** The fetch Claude and GPT are called through, for tests. */
  fetch?: typeof fetch
}

const isInked = (page: NotePage) => page.strokes.length > 0

/** How a failed call is answered: too_long as the request being too large, anything else as the model failing. */
const failed = (error: NoteAiError) => fail(error === 'too_long' ? 413 : 502, error)

interface NoteAiContext {
  db: Pool
  userId: number
  noteId: string
  request: Request
  callOptions: NoteAiOptions
}

interface ReadyPage {
  number: number
  text: string
}

/**
 * Makes one call with the model that answers the reader, on their key, or their endpoint with its key if one is saved:
 * it takes a unit of the reader's note AI quota first, recorded as `note.ai_used`, and settles it with the call's
 * tokens or its error. Answers the call's result, a 409 when the reader has neither a key nor an endpoint, a 429 past
 * the limit, or a 413/502 response when the call fails.
 */
async function use<T extends object>(
  { db, userId, noteId, request }: NoteAiContext,
  action: 'read' | 'summary' | 'cards' | 'ask',
  call: (target: NoteAiTarget, apiKey: string | null) => Promise<NoteAiResult<T>>,
): Promise<(T & { model: string }) | Response> {
  const target = await readerAiTarget(db, userId)
  if (!target) return fail(409, 'no_key')
  const taken = await take(db, userId, 'note-ai', {
    ip: requestIp(request),
    detail: { note: noteId, action, model: modelOf(target) },
  })
  if (!taken.ok) return fail(429, 'rate', { retryAt: taken.retryAt.toISOString() })
  const result = await withTargetKey(db, userId, target, (apiKey) => call(target, apiKey))
  const spent = { inputTokens: result.inputTokens, outputTokens: result.outputTokens }
  if ('error' in result) {
    await taken.settle({ error: result.error, ...spent })
    return failed(result.error)
  }
  await taken.settle(spent)
  return result
}

/**
 * Keeps the reader's own text of a page, or drops it for the one read since. Neither calls a model, so they need no key
 * and take none of the AI quota, only the reader's note saves for the minute.
 */
async function changeOwnText(
  db: Pool,
  userId: number,
  noteId: string,
  input: Extract<NoteAiBody, { action: 'correct' | 'drop-own' }>,
): Promise<Answered<NoteAiAnswer> | Response> {
  const retryAt = await takePace(db, 'note-save', String(userId))
  if (retryAt) return fail(429, 'limited', { retryAt: retryAt.toISOString() })
  if (input.action === 'drop-own') {
    const left = await dropOwnText(db, userId, noteId, input.pageId)
    return left ? { status: 200, answer: { action: 'drop-own', text: pageTextView(left) } } : fail(404, 'not_found')
  }
  const saved = await saveOwnText(db, userId, noteId, input.pageId, input)
  if (saved === 'missing') return fail(404, 'not_found')
  if (saved === 'empty') return fail(400, 'empty')
  if (saved === 'conflict') return fail(409, 'conflict')
  if (saved === 'changed') {
    const now = (await pageTexts(db, userId, noteId)).find((text) => text.pageId === input.pageId)
    return fail(409, 'changed', { text: now ? pageTextView(now) : null })
  }
  return { status: 200, answer: { action: 'correct', text: saved && pageTextView(saved) } }
}

/** Reads one inked page's handwriting, or answers the stored text when the page hasn't changed since. */
async function readNotePage(
  context: NoteAiContext,
  texts: readonly StoredPageText[],
  pageId: string,
): Promise<Answered<NoteAiAnswer> | Response> {
  const { db, userId, noteId, callOptions } = context
  const page = await storedPage(db, userId, noteId, pageId)
  if (!page) return fail(404, 'not_found')
  if (!isInked(page.page)) return fail(400, 'empty')
  const known = texts.find((text) => text.pageId === pageId)
  if (known?.current) return { status: 200, answer: { action: 'read', text: pageTextView(known) } }
  /** The page is drawn only once the quota is taken, so the limit bounds the server's own work too. */
  const result = await use(context, 'read', (target, apiKey) =>
    readPage(target, pageImage(page.page), known?.own?.text ?? null, apiKey, callOptions),
  )
  if (result instanceof Response) return result
  /** The md5 read with the page: if the page changed during the call, the text is stored as out of date. */
  const saved = await savePageText(db, userId, noteId, pageId, {
    text: result.text,
    model: result.model,
    pageMd5: page.md5,
  })
  const stored = (await pageTexts(db, userId, noteId)).find((text) => text.pageId === pageId)
  if (saved === 'missing' || !stored) return fail(404, 'not_found')
  return { status: 200, answer: { action: 'read', text: pageTextView(stored) } }
}

/**
 * Every inked page's current text, in page order, or a refusal when the note has no ink or any inked page has no
 * current text yet.
 */
function readyInkedPages(note: NoteRow, texts: readonly StoredPageText[]): ReadyPage[] | Response {
  const inked = note.pages
    .map(({ id, page }, index) => ({ id, page, number: index + 1 }))
    .filter((entry) => isInked(entry.page))
  if (inked.length === 0) return fail(400, 'empty')
  const current = new Map(texts.filter((text) => text.current).map((text) => [text.pageId, text.text]))
  const unread = inked.filter((entry) => !current.has(entry.id)).map((entry) => entry.id)
  if (unread.length) return fail(409, 'unread', { pageIds: unread })
  return inked.map((entry) => ({ number: entry.number, text: current.get(entry.id) as string }))
}

async function summaryForNote(
  context: NoteAiContext,
  pagesText: readonly string[],
): Promise<Answered<NoteAiAnswer> | Response> {
  const result = await use(context, 'summary', (target, apiKey) =>
    summariseNote(target, pagesText, apiKey, context.callOptions),
  )
  if (result instanceof Response) return result
  return { status: 200, answer: { action: 'summary', summary: result.summary, model: result.model } }
}

async function askAboutNote(
  context: NoteAiContext,
  pages: readonly ReadyPage[],
  input: Extract<NoteAiBody, { action: 'ask' }>,
): Promise<Answered<NoteAiAnswer> | Response> {
  const result = await use(context, 'ask', (target, apiKey) =>
    askNote(target, pages, input.turns, input.question, apiKey, context.callOptions),
  )
  if (result instanceof Response) return result
  return {
    status: 200,
    answer: { action: 'ask', answer: result.answer, pages: result.pages, model: result.model },
  }
}

async function cardsForNote(
  context: NoteAiContext,
  note: NoteRow,
  pagesText: readonly string[],
): Promise<Answered<NoteAiAnswer> | Response> {
  const link = await linkOf(context.db, context.userId, note)
  const place = link?.place
  if (!link || !place) return fail(409, 'no_book')
  const result = await use(context, 'cards', (target, apiKey) =>
    noteCards(target, pagesText, link.book.title, apiKey, context.callOptions),
  )
  if (result instanceof Response) return result
  return {
    status: 200,
    answer: {
      action: 'cards',
      cards: result.cards,
      book: link.book,
      position: fromStored(place.chapter, place.page),
      model: result.model,
    },
  }
}

/**
 * The AI endpoint for one of the reader's notes. `correct` and `drop-own` change the reader's own text of a page, with
 * no call to a model. `read` reads one inked page's handwriting with the reader's model and
 * keeps its text, or answers the text it has when the page hasn't changed since, without a call. `summary`, `cards` and
 * `ask` use the text of every inked page, which must all be read and current; cards also need the note attached to a book
 * whose place is found.
 */
export const handleNoteAi = (request: Request, id: string, options: NoteAiHandlerOptions = {}) =>
  noteAis.serve(
    noteAi(id),
    request,
    { log: 'note ai', before: () => (isUuid(id) ? undefined : fail(404, 'not_found')) },
    async ({ session, db, input }) => {
      const { userId } = session
      if (input.action === 'correct' || input.action === 'drop-own') return changeOwnText(db, userId, id, input)
      const note = await getNote(db, userId, id)
      if (!note) return fail(404, 'not_found')
      const context: NoteAiContext = {
        db,
        userId,
        noteId: id,
        request,
        callOptions: { fetch: options.fetch, signal: request.signal },
      }
      const texts = await pageTexts(db, userId, id)
      if (input.action === 'read') return readNotePage(context, texts, input.pageId)
      const pages = readyInkedPages(note, texts)
      if (pages instanceof Response) return pages
      if (input.action === 'summary')
        return summaryForNote(
          context,
          pages.map((page) => page.text),
        )
      if (input.action === 'ask') return askAboutNote(context, pages, input)
      return cardsForNote(
        context,
        note,
        pages.map((page) => page.text),
      )
    },
  )
