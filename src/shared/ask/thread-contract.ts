import { endpoint } from '../lib/endpoint.ts'
import { exactly, isObject } from '../lib/json-shape.ts'
import { isUuid } from '../uuid.ts'
import { parseThreadValue, type Thread } from './thread.ts'

/** What the Ask panel asks of a book's kept conversations. The id is the browser's, a UUID. */
export type AskThreadsBody =
  | { action: 'list' }
  | { action: 'open'; id: string }
  | { action: 'save'; id: string; thread: Thread }
  | { action: 'delete'; id: string }
  | { action: 'delete_book' }

/** A kept conversation as History lists it. `turns` counts questions and answers alike. */
export interface AskThreadSummary {
  id: string
  title: string
  turns: number
  updatedAt: string
}

/** `keep`: whether the reader keeps conversations in their account now; the list holds what was kept either way. */
export interface AskThreadsList {
  keep: boolean
  threads: AskThreadSummary[]
}

export interface AskThreadOpened {
  id: string
  thread: Thread
  updatedAt: string
}

export interface AskThreadSaved {
  updatedAt: string
}

export interface AskThreadsDeleted {
  deleted: number
}

export type AskThreadsAnswer = AskThreadsList | AskThreadOpened | AskThreadSaved | AskThreadsDeleted

/**
 * `taken`: the id is another reader's or another book's. `off`: the reader has turned keeping off, which a tab opened
 * before then may not know yet.
 */
export type AskThreadsErrorCode = 'signed_out' | 'not_found' | 'invalid' | 'taken' | 'off' | 'failed'

/** Turns keeping conversations on or off; `deleteKept` (only with off) also deletes every conversation kept. */
export type AskHistoryBody = { keep: true } | { keep: false; deleteKept?: true }

/** The setting as it is now, and how many conversations were deleted with it. */
export interface AskHistoryAnswer {
  keep: boolean
  deleted: number
}

export type AskHistoryErrorCode = 'signed_out' | 'invalid' | 'failed'

/** The id as the server keeps it: a UUID, lower-cased, so the same conversation never has two. */
function idOf(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const id = value.toLowerCase()
  return isUuid(id) ? id : null
}

/**
 * The body checked: a known action with exactly the fields it takes. A save's thread goes through the same parser the
 * panel reads it with, which keeps its last THREAD_TURNS_MAX turns; a thread with no turns left is refused.
 */
export function parseAskThreadsBody(value: unknown): AskThreadsBody | null {
  if (!isObject(value)) return null
  const { action } = value
  if (action === 'list' || action === 'delete_book') return exactly(value, ['action']) ? { action } : null
  if (action === 'open' || action === 'delete') {
    const id = exactly(value, ['action', 'id']) ? idOf(value.id) : null
    return id ? { action, id } : null
  }
  if (action !== 'save' || !exactly(value, ['action', 'id', 'thread'])) return null
  const id = idOf(value.id)
  const thread = parseThreadValue(value.thread)
  return id && thread?.turns.length ? { action, id, thread } : null
}

export function parseAskHistoryBody(value: unknown): AskHistoryBody | null {
  if (!isObject(value)) return null
  if (exactly(value, ['keep'])) {
    if (value.keep === true) return { keep: true }
    if (value.keep === false) return { keep: false }
    return null
  }
  return exactly(value, ['keep', 'deleteKept']) && value.keep === false && value.deleteKept === true
    ? { keep: false, deleteKept: true }
    : null
}

/** A book's kept Ask conversations, under the reader's account. */
export const askThreadsEndpoint = (book: string) =>
  endpoint<AskThreadsBody, AskThreadsAnswer, { error: AskThreadsErrorCode }>()({
    path: `/account/ask-threads/${encodeURIComponent(book)}`,
    parse: parseAskThreadsBody,
  })

export const ASK_HISTORY_PATH = '/account/ask-history'

/** Whether the reader's Ask conversations are kept in their account. */
export const askHistoryEndpoint = endpoint<AskHistoryBody, AskHistoryAnswer, { error: AskHistoryErrorCode }>()({
  path: ASK_HISTORY_PATH,
  parse: parseAskHistoryBody,
})
