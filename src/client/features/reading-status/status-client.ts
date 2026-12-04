import { type ChangeResult, post, readChange } from '~/client/lib/post'
import { isObject } from '~/shared/lib/json-shape'
import { isReadingStatus, type ReadingStatus, type StatusView } from '~/shared/reading-status/status'

export type StatusProblem = 'signed_out' | 'not_found' | 'invalid' | 'failed' | 'offline'

export type StatusResult = ChangeResult<StatusView, StatusProblem>

const isStopped = (value: unknown): value is StatusView['stopped'] =>
  value === null || (isObject(value) && typeof value.label === 'string' && typeof value.href === 'string')

/** The status in a success's body, or undefined when it isn't one. */
function viewOf(body: Record<string, unknown>): StatusView | undefined {
  const { status, reads, finishedAt, stopped } = body
  if (status !== null && !isReadingStatus(status)) return undefined
  if (typeof reads !== 'number' || !Number.isInteger(reads) || reads < 0) return undefined
  if (finishedAt !== null && typeof finishedAt !== 'string') return undefined
  if (!isStopped(stopped)) return undefined
  return { status, reads, finishedAt, stopped: stopped && { label: stopped.label, href: stopped.href } }
}

export function readStatusAnswer(response: Response): Promise<StatusResult> {
  return readChange(response, viewOf, ['signed_out', 'not_found', 'invalid'])
}

async function send(body: unknown): Promise<StatusResult> {
  let response: Response
  try {
    response = await post('/account/reading-status', body)
  } catch {
    return { ok: false, problem: 'offline' }
  }
  return readStatusAnswer(response)
}

export const setStatus = (book: string, status: ReadingStatus | null) => send({ book, status })

export const readAgain = (book: string) => send({ book, intent: 'read_again' })
