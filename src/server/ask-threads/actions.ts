import '@tanstack/react-start/server-only'
import {
  type AskHistoryErrorCode,
  type AskThreadSummary,
  type AskThreadsErrorCode,
  askHistoryEndpoint,
  askThreadsEndpoint,
} from '~/shared/ask/thread-contract'
import { recordEvent } from '../audit.ts'
import { requestIp } from '../auth.ts'
import { openBook } from '../books/book.ts'
import { type Gate, signedInEndpoints } from '../signed-in.ts'
import {
  deleteAllThreads,
  deleteBookThreads,
  deleteThread,
  getKeepAskHistory,
  getThread,
  listThreads,
  saveThread,
  setKeepAskHistory,
  type ThreadSummaryRow,
} from './store.ts'

/** A conversation at its longest, 100 turns with their citations and quizzes, with room to spare. */
const MAX_BODY_BYTES = 512 * 1024

const threads = signedInEndpoints<AskThreadsErrorCode>({ maxBytes: MAX_BODY_BYTES })
const { fail } = threads

const history = signedInEndpoints<AskHistoryErrorCode>({
  maxBytes: 1024,
  codes: { signedOut: 'signed_out', invalid: 'invalid', failed: 'failed' },
})

const toSummary = (row: ThreadSummaryRow): AskThreadSummary => ({
  id: row.id,
  title: row.title,
  turns: row.turnCount,
  updatedAt: row.updatedAt.toISOString(),
})

/** The book, when the reader can open it: a catalogue book or their own, an audiobook asked about in the player too. */
async function askedBook({ session, db }: Gate, slug: string) {
  return (await openBook(db, session.userId, slug)) ?? fail(404, 'not_found')
}

/**
 * A book's kept Ask conversations. `list` answers them, newest first, with whether keeping is on; `open` one of them;
 * `save` replaces one under the browser's id, while keeping is on; `delete` and `delete_book` answer how many went.
 * Saving sends nothing to a provider, so there is no quota: the per-book and per-reader caps bound the rows.
 */
export const handleAskThreads = (request: Request, slug: string) =>
  threads.serve(
    askThreadsEndpoint(slug),
    request,
    { log: 'ask threads', before: (gate) => askedBook(gate, slug) },
    async ({ session, db, pre, input }) => {
      const { userId } = session
      const book = pre.ref
      switch (input.action) {
        case 'list': {
          const [keep, rows] = await Promise.all([getKeepAskHistory(db, userId), listThreads(db, userId, book)])
          return { status: 200, answer: { keep, threads: rows.map(toSummary) } }
        }
        case 'open': {
          const row = await getThread(db, userId, book, input.id)
          if (!row) return fail(404, 'not_found')
          return { status: 200, answer: { id: row.id, thread: row.thread, updatedAt: row.updatedAt.toISOString() } }
        }
        case 'save': {
          const saved = await saveThread(db, userId, book, input.id, input.thread)
          if (saved === 'off') return fail(409, 'off')
          if (saved === 'missing') return fail(404, 'not_found')
          if (saved === 'taken') return fail(409, 'taken')
          return { status: 200, answer: { updatedAt: saved.updatedAt.toISOString() } }
        }
        case 'delete':
          return { status: 200, answer: { deleted: await deleteThread(db, userId, book, input.id) } }
        case 'delete_book':
          return { status: 200, answer: { deleted: await deleteBookThreads(db, userId, book) } }
      }
    },
  )

/**
 * Turns keeping Ask conversations in the account on or off, recording `ask.history_changed` when it changes, as
 * `vocabulary.saving_changed` is. With `deleteKept` it also deletes every conversation kept, and answers how many.
 */
export const handleAskHistorySetting = (request: Request) =>
  history.serve(askHistoryEndpoint, request, { log: 'ask history setting' }, async ({ session, db, input }) => {
    const { userId } = session
    /** One transaction, under the reader's lock, so no save lands between turning keeping off and the delete. */
    const { previous, deleted } = await db.begin(async (tx) => ({
      previous: await setKeepAskHistory(tx, userId, input.keep),
      deleted: !input.keep && input.deleteKept ? await deleteAllThreads(tx, userId) : 0,
    }))
    if (previous !== input.keep || deleted > 0)
      await recordEvent(db, 'ask.history_changed', {
        userId,
        ip: requestIp(request),
        detail: { from: previous, to: input.keep, ...(!input.keep && input.deleteKept ? { deleted } : {}) },
      })
    return { status: 200, answer: { keep: input.keep, deleted } }
  })
