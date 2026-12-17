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
import { dropOwnText, pageTexts, pageTextView, saveOwnText, savePageText, storedPage } from './page-texts.ts'
import { getNote } from './store.ts'

const noteAis = signedInEndpoints<NoteAiErrorCode, NoteAiRefusal>({ maxBytes: NOTE_AI_MAX_BYTES })
const { fail } = noteAis

export interface NoteAiHandlerOptions {
  /** The fetch Claude and GPT are called through, for tests. */
  fetch?: typeof fetch
}

const isInked = (page: NotePage) => page.strokes.length > 0

/** How a failed call is answered: too_long as the request being too large, anything else as the model failing. */
const failed = (error: NoteAiError) => fail(error === 'too_long' ? 413 : 502, error)

interface Use {
  db: Pool
  userId: number
  noteId: string
  action: 'read' | 'summary' | 'cards' | 'ask'
  request: Request
}

/**
 * Makes one call with the model that answers the reader, on their key, or their endpoint with its key if one is saved:
 * it takes a unit of the reader's note AI quota first, recorded as `note.ai_used`, and settles it with the call's
 * tokens or its error. Answers the call's result, a 409 when the reader has neither a key nor an endpoint, or a 429
 * past the limit.
 */
async function use<R extends NoteAiResult<object>>(
  { db, userId, noteId, action, request }: Use,
  call: (target: NoteAiTarget, apiKey: string | null) => Promise<R>,
): Promise<R | Response> {
  const target = await readerAiTarget(db, userId)
  if (!target) return fail(409, 'no_key')
  const taken = await take(db, userId, 'note-ai', {
    ip: requestIp(request),
    detail: { note: noteId, action, model: modelOf(target) },
  })
  if (!taken.ok) return fail(429, 'rate', { retryAt: taken.retryAt.toISOString() })
  const result = await withTargetKey(db, userId, target, (apiKey) => call(target, apiKey))
  const spent = { inputTokens: result.inputTokens, outputTokens: result.outputTokens }
  await taken.settle('error' in result ? { error: result.error, ...spent } : spent)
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
      const callOptions: NoteAiOptions = { fetch: options.fetch, signal: request.signal }
      const texts = await pageTexts(db, userId, id)

      if (input.action === 'read') {
        const page = await storedPage(db, userId, id, input.pageId)
        if (!page) return fail(404, 'not_found')
        if (!isInked(page.page)) return fail(400, 'empty')
        const known = texts.find((text) => text.pageId === input.pageId)
        if (known?.current)
          return { status: 200, answer: { action: 'read', text: pageTextView(known) } satisfies NoteAiAnswer }
        /** The page is drawn only once the quota is taken, so the limit bounds the server's own work too. */
        const result = await use({ db, userId, noteId: id, action: 'read', request }, (target, apiKey) =>
          readPage(target, pageImage(page.page), known?.own?.text ?? null, apiKey, callOptions),
        )
        if (result instanceof Response) return result
        if ('error' in result) return failed(result.error)
        /** The md5 read with the page: if the page changed during the call, the text is stored as out of date. */
        const saved = await savePageText(db, userId, id, input.pageId, {
          text: result.text,
          model: result.model,
          pageMd5: page.md5,
        })
        const stored = (await pageTexts(db, userId, id)).find((text) => text.pageId === input.pageId)
        if (saved === 'missing' || !stored) return fail(404, 'not_found')
        return { status: 200, answer: { action: 'read', text: pageTextView(stored) } satisfies NoteAiAnswer }
      }

      const inked = note.pages
        .map(({ id, page }, index) => ({ id, page, number: index + 1 }))
        .filter((entry) => isInked(entry.page))
      if (inked.length === 0) return fail(400, 'empty')
      const current = new Map(texts.filter((text) => text.current).map((text) => [text.pageId, text.text]))
      const unread = inked.filter((entry) => !current.has(entry.id)).map((entry) => entry.id)
      if (unread.length) return fail(409, 'unread', { pageIds: unread })
      const pagesText = inked.map((entry) => current.get(entry.id) as string)

      if (input.action === 'summary') {
        const result = await use({ db, userId, noteId: id, action: 'summary', request }, (target, apiKey) =>
          summariseNote(target, pagesText, apiKey, callOptions),
        )
        if (result instanceof Response) return result
        if ('error' in result) return failed(result.error)
        return {
          status: 200,
          answer: { action: 'summary', summary: result.summary, model: result.model } satisfies NoteAiAnswer,
        }
      }

      if (input.action === 'ask') {
        const pages = inked.map(({ number }, i) => ({ number, text: pagesText[i] as string }))
        const result = await use({ db, userId, noteId: id, action: 'ask', request }, (target, apiKey) =>
          askNote(target, pages, input.turns, input.question, apiKey, callOptions),
        )
        if (result instanceof Response) return result
        if ('error' in result) return failed(result.error)
        return {
          status: 200,
          answer: {
            action: 'ask',
            answer: result.answer,
            pages: result.pages,
            model: result.model,
          } satisfies NoteAiAnswer,
        }
      }

      const link = await linkOf(db, userId, note)
      const place = link?.place
      if (!link || !place) return fail(409, 'no_book')
      const result = await use({ db, userId, noteId: id, action: 'cards', request }, (target, apiKey) =>
        noteCards(target, pagesText, link.book.title, apiKey, callOptions),
      )
      if (result instanceof Response) return result
      if ('error' in result) return failed(result.error)
      return {
        status: 200,
        answer: {
          action: 'cards',
          cards: result.cards,
          book: link.book,
          position: fromStored(place.chapter, place.page),
          model: result.model,
        } satisfies NoteAiAnswer,
      }
    },
  )
