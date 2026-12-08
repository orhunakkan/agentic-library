import { type ChangeResult, post, readChange } from '~/client/lib/post'
import { parseThreadValue, type Thread } from '~/shared/ask/thread'
import {
  type AskHistoryAnswer,
  type AskThreadOpened,
  type AskThreadSaved,
  type AskThreadSummary,
  type AskThreadsBody,
  type AskThreadsDeleted,
  type AskThreadsErrorCode,
  type AskThreadsList,
  askHistoryEndpoint,
  askThreadsEndpoint,
} from '~/shared/ask/thread-contract'
import { isObject } from '~/shared/lib/json-shape'

export type ThreadsResult<T> = ChangeResult<T, AskThreadsErrorCode>

const CODES = ['signed_out', 'not_found', 'invalid', 'taken', 'off'] as const satisfies readonly AskThreadsErrorCode[]

const isText = (value: unknown): value is string => typeof value === 'string'
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0

const isSummary = (value: unknown): value is AskThreadSummary =>
  isObject(value) && isText(value.id) && isText(value.title) && isCount(value.turns) && isText(value.updatedAt)

/** Posts a body and checks the answer with `pick`; a request that never arrives is `failed`. */
async function send<T>(
  path: string,
  body: unknown,
  pick: (answer: Record<string, unknown>) => T | undefined,
): Promise<ThreadsResult<T>> {
  try {
    return await readChange(await post(path, body), pick, CODES)
  } catch {
    return { ok: false, problem: 'failed' }
  }
}

const ask = <T>(book: string, body: AskThreadsBody, pick: (answer: Record<string, unknown>) => T | undefined) =>
  send(askThreadsEndpoint(book).path, body, pick)

const listOf = (answer: Record<string, unknown>): AskThreadsList | undefined =>
  typeof answer.keep === 'boolean' && Array.isArray(answer.threads) && answer.threads.every(isSummary)
    ? { keep: answer.keep, threads: answer.threads }
    : undefined

function openedOf(answer: Record<string, unknown>): AskThreadOpened | undefined {
  const thread = parseThreadValue(answer.thread)
  return thread && isText(answer.id) && isText(answer.updatedAt)
    ? { id: answer.id, thread, updatedAt: answer.updatedAt }
    : undefined
}

const savedOf = (answer: Record<string, unknown>): AskThreadSaved | undefined =>
  isText(answer.updatedAt) ? { updatedAt: answer.updatedAt } : undefined

const deletedOf = (answer: Record<string, unknown>): AskThreadsDeleted | undefined =>
  isCount(answer.deleted) ? { deleted: answer.deleted } : undefined

const historyOf = (answer: Record<string, unknown>): AskHistoryAnswer | undefined =>
  typeof answer.keep === 'boolean' && isCount(answer.deleted)
    ? { keep: answer.keep, deleted: answer.deleted }
    : undefined

/** A book's Ask conversations kept in the reader's account, and the setting that keeps them: one call per action. */
export const threadsApi = {
  list: (book: string) => ask(book, { action: 'list' }, listOf),
  open: (book: string, id: string) => ask(book, { action: 'open', id }, openedOf),
  save: (book: string, id: string, thread: Thread) => ask(book, { action: 'save', id, thread }, savedOf),
  remove: (book: string, id: string) => ask(book, { action: 'delete', id }, deletedOf),
  removeBook: (book: string) => ask(book, { action: 'delete_book' }, deletedOf),
  /** `deleteKept`, only with keeping off, also deletes every conversation kept. */
  setKeep: (keep: boolean, deleteKept = false) =>
    send(askHistoryEndpoint.path, !keep && deleteKept ? { keep, deleteKept } : { keep }, historyOf),
}

export type ThreadsApi = typeof threadsApi
