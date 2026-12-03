import type { PagePosition } from '~/shared/content/position'
import { AI_PROVIDERS } from '~/shared/lib/ai-models'
import { isObject, isOneOf } from '~/shared/lib/json-shape'
import {
  XRAY_KINDS,
  type XrayBody,
  type XrayEntry,
  type XrayErrorCode,
  type XrayMention,
  type XrayState,
  xrayEndpoint,
} from '~/shared/xray/contract'

/** Why a call answered nothing to show: the endpoint's code, no connection, or the reader's Stop. */
export type XrayProblem = XrayErrorCode | 'offline' | 'stopped'

export type XrayResult<T> = { ok: true; value: T } | { ok: false; problem: XrayProblem }

const BUILD_ERRORS = [
  'rate',
  'key_rejected',
  'billing',
  'busy',
  'too_long',
  'bad_format',
  'unreachable',
  'failed',
] as const
const CODES: readonly XrayErrorCode[] = ['signed_out', 'not_found', 'invalid', 'no_key', ...BUILD_ERRORS]

const isText = (value: unknown): value is string => typeof value === 'string'
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value)
const isList = <T>(value: unknown, each: (item: unknown) => item is T): value is T[] =>
  Array.isArray(value) && value.every(each)

const isNote = (value: unknown) =>
  isObject(value) && isCount(value.chapter) && isText(value.chapterTitle) && isText(value.note)

function isEntry(value: unknown): value is XrayEntry {
  return (
    isObject(value) &&
    isText(value.name) &&
    isOneOf(value.kind, XRAY_KINDS) &&
    isList(value.aliases, isText) &&
    isCount(value.firstChapter) &&
    Array.isArray(value.notes) &&
    value.notes.every(isNote)
  )
}

function isEstimate(value: unknown): boolean {
  return (
    isObject(value) &&
    isCount(value.chapters) &&
    isCount(value.tokens) &&
    isOneOf(value.provider, Object.keys(AI_PROVIDERS)) &&
    isText(value.model) &&
    isText(value.modelName)
  )
}

function isStopped(value: unknown): boolean {
  return (
    value === null ||
    (isObject(value) && isOneOf(value.error, BUILD_ERRORS) && (value.retryAt === null || isText(value.retryAt)))
  )
}

function isCurrent(value: unknown): boolean {
  return (
    isObject(value) &&
    isCount(value.tokens) &&
    (value.builtTo === null || isText(value.builtTo)) &&
    typeof value.upToDate === 'boolean' &&
    typeof value.builtWhole === 'boolean'
  )
}

/** Whether an answer is a whole X-Ray state, every field of the shape the tab reads. */
function isState(value: unknown): value is XrayState {
  return (
    isObject(value) &&
    isList(value.entries, isEntry) &&
    isList(value.built, isCount) &&
    isList(value.missing, isCount) &&
    isCount(value.chapter) &&
    isEstimate(value.estimate) &&
    isCurrent(value.current) &&
    typeof value.canBuild === 'boolean' &&
    isStopped(value.stopped)
  )
}

function isMention(value: unknown): value is XrayMention {
  return (
    isObject(value) &&
    isText(value.href) &&
    isText(value.label) &&
    Array.isArray(value.snippet) &&
    value.snippet.every((part) => isObject(part) && isText(part.text) && typeof part.hit === 'boolean')
  )
}

/** Posts one X-Ray action and checks the answer with `pick`; the answer is unknown until it has been. */
async function send<T>(
  book: string,
  body: XrayBody,
  pick: (answer: unknown) => T | undefined,
  signal?: AbortSignal,
): Promise<XrayResult<T>> {
  let response: Response
  try {
    response = await fetch(xrayEndpoint(book).path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
  } catch {
    return { ok: false, problem: signal?.aborted ? 'stopped' : 'offline' }
  }
  const answer: unknown = await response.json().catch(() => null)
  if (response.ok) {
    const value = pick(answer)
    return value === undefined ? { ok: false, problem: 'failed' } : { ok: true, value }
  }
  const code = isObject(answer) ? answer.error : null
  return { ok: false, problem: CODES.find((c) => c === code) ?? 'failed' }
}

const stateOf = (answer: unknown) => (isState(answer) ? answer : undefined)

/** The book's X-Ray as the reader may see it at `position`. */
export const loadXray = (book: string, position: PagePosition) => send(book, { position, action: 'view' }, stateOf)

/** Builds the next missing chapters, up to three, and answers the state after them. */
export const buildXray = (book: string, position: PagePosition, signal?: AbortSignal) =>
  send(book, { position, action: 'build' }, stateOf, signal)

/** Builds the reader's chapter up to their page, and answers the state after. */
export const buildCurrentXray = (book: string, position: PagePosition) =>
  send(book, { position, action: 'build', scope: 'current' }, stateOf)

/** Deletes the book's X-Ray, and answers the state after. */
export const deleteXray = (book: string, position: PagePosition) => send(book, { position, action: 'delete' }, stateOf)

/** The pages up to `position` that name an entry, by its name. */
export const xrayMentions = (book: string, position: PagePosition, name: string) =>
  send(book, { position, action: 'mentions', name }, (answer) =>
    isObject(answer) && isList(answer.mentions, isMention) ? answer.mentions : undefined,
  )
