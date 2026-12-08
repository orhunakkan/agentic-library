import '@tanstack/react-start/server-only'
import { fromStored } from '~/shared/content/position'
import { type AiModelId, providerOf } from '~/shared/lib/ai-models'
import { type NoteAiAnswer, type NoteAiErrorCode, type NoteAiRefusal, noteAi } from '~/shared/notes/ai-contract'
import type { NotePage } from '~/shared/notes/format'
import { isUuid } from '../../shared/uuid.ts'
import { getEndpoint } from '../ai-endpoint/store.ts'
import { canUse, withApiKey, withOptionalKey } from '../api-keys.ts'
import { requestIp } from '../auth.ts'
import type { Pool } from '../db.ts'
import { take } from '../quota.ts'
import { signedInEndpoints } from '../signed-in.ts'
import { getAiModel } from '../users.ts'
import {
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
import { pageTexts, pageTextView, savePageText, storedPage } from './page-texts.ts'
import { getNote } from './store.ts'

const MAX_BODY_BYTES = 1024

const noteAis = signedInEndpoints<NoteAiErrorCode, NoteAiRefusal>({ maxBytes: MAX_BODY_BYTES })
const { fail } = noteAis

export interface NoteAiHandlerOptions {
  /** The fetch Claude and GPT are called through, for tests. */
  fetch?: typeof fetch
}

/** The model that answers the reader: their Ask choice on their key, or their endpoint; null when they have neither. */
async function whoAnswers(db: Pool, userId: number): Promise<NoteAiTarget | null> {
  const choice = await getAiModel(db, userId)
  const provider = providerOf(choice)
  if (provider === 'compatible') {
    const endpoint = await getEndpoint(db, userId)
    return endpoint && { provider, endpoint }
  }
  return (await canUse(db, userId, provider)) ? { provider, model: choice as AiModelId } : null
}

const modelOf = (target: NoteAiTarget) => (target.provider === 'compatible' ? target.endpoint.model : target.model)

const isInked = (page: NotePage) => page.strokes.length > 0

/** How a failed call is answered: too_long as the request being too large, anything else as the model failing. */
const failed = (error: NoteAiError) => fail(error === 'too_long' ? 413 : 502, error)

interface Use {
  db: Pool
  userId: number
  noteId: string
  action: 'read' | 'summary' | 'cards'
  target: NoteAiTarget
  request: Request
}

/**
 * Makes one call on the reader's key, or their endpoint with its key if one is saved: it takes a unit of the reader's
 * note AI quota first, recorded as `note.ai_used`, and settles it with the call's tokens or its error. Answers the
 * call's result, or a 429 past the limit.
 */
async function use<R extends NoteAiResult<object>>(
  { db, userId, noteId, action, target, request }: Use,
  call: (apiKey: string | null) => Promise<R>,
): Promise<R | Response> {
  const taken = await take(db, userId, 'note-ai', {
    ip: requestIp(request),
    detail: { note: noteId, action, model: modelOf(target) },
  })
  if (!taken.ok) return fail(429, 'rate', { retryAt: taken.retryAt.toISOString() })
  const result =
    target.provider === 'compatible'
      ? await withOptionalKey(userId, 'compatible', call, db)
      : await withApiKey(userId, target.provider, call, db)
  const spent = { inputTokens: result.inputTokens, outputTokens: result.outputTokens }
  await taken.settle('error' in result ? { error: result.error, ...spent } : spent)
  return result
}

/**
 * The AI endpoint for one of the reader's notes. `read` reads one inked page's handwriting with the reader's model and
 * keeps its text, or answers the text it has when the page hasn't changed since, without a call. `summary` and `cards`
 * use the text of every inked page, which must all be read and current; cards also need the note attached to a book
 * whose place is found.
 */
export const handleNoteAi = (request: Request, id: string, options: NoteAiHandlerOptions = {}) =>
  noteAis.serve(
    noteAi(id),
    request,
    { log: 'note ai', before: () => (isUuid(id) ? undefined : fail(404, 'not_found')) },
    async ({ session, db, input }) => {
      const { userId } = session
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
        const target = await whoAnswers(db, userId)
        if (!target) return fail(409, 'no_key')
        /** The page is drawn only once the quota is taken, so the limit bounds the server's own work too. */
        const result = await use({ db, userId, noteId: id, action: 'read', target, request }, (apiKey) =>
          readPage(target, pageImage(page.page), apiKey, callOptions),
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

      const inked = note.pages.filter((entry) => isInked(entry.page))
      if (inked.length === 0) return fail(400, 'empty')
      const current = new Map(texts.filter((text) => text.current).map((text) => [text.pageId, text.text]))
      const unread = inked.filter((entry) => !current.has(entry.id)).map((entry) => entry.id)
      if (unread.length) return fail(409, 'unread', { pageIds: unread })
      const pagesText = inked.map((entry) => current.get(entry.id) as string)

      if (input.action === 'summary') {
        const target = await whoAnswers(db, userId)
        if (!target) return fail(409, 'no_key')
        const result = await use({ db, userId, noteId: id, action: 'summary', target, request }, (apiKey) =>
          summariseNote(target, pagesText, apiKey, callOptions),
        )
        if (result instanceof Response) return result
        if ('error' in result) return failed(result.error)
        return {
          status: 200,
          answer: { action: 'summary', summary: result.summary, model: result.model } satisfies NoteAiAnswer,
        }
      }

      const link = await linkOf(db, userId, note)
      const place = link?.place
      if (!link || !place) return fail(409, 'no_book')
      const target = await whoAnswers(db, userId)
      if (!target) return fail(409, 'no_key')
      const result = await use({ db, userId, noteId: id, action: 'cards', target, request }, (apiKey) =>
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
