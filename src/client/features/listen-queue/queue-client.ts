import { type ChangeResult, post, readChange } from '~/client/lib/post'
import { isObject, isOneOf } from '~/shared/lib/json-shape'
import { LISTEN_QUEUE, type QueueChange, type QueueItem } from '~/shared/listen-queue/contract'

export type QueueProblem = 'signed_out' | 'not_found' | 'invalid' | 'full' | 'failed' | 'offline'

export type QueueResult = ChangeResult<QueueItem[], QueueProblem>

const KINDS = ['book', 'article'] as const

function itemOf(value: unknown): QueueItem | null {
  if (!isObject(value)) return null
  const { book, title, author, kind, href } = value
  if (typeof book !== 'string' || typeof title !== 'string' || typeof author !== 'string') return null
  if (!isOneOf(kind, KINDS) || typeof href !== 'string') return null
  return { book, title, author, kind, href }
}

/** The queue in a success's body, or undefined when it isn't one. */
function itemsOf(body: Record<string, unknown>): QueueItem[] | undefined {
  if (!Array.isArray(body.items)) return undefined
  const items = body.items.map(itemOf)
  return items.every((item) => item !== null) ? (items as QueueItem[]) : undefined
}

/** Sends one change to the reader's queue, and answers the queue as the server now holds it. */
export async function changeQueue(change: QueueChange): Promise<QueueResult> {
  let response: Response
  try {
    response = await post(LISTEN_QUEUE.path, change)
  } catch {
    return { ok: false, problem: 'offline' }
  }
  return readChange(response, itemsOf, ['signed_out', 'not_found', 'invalid', 'full'])
}
