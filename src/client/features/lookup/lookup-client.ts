import { post } from '~/client/lib/post'
import { isObject, isString } from '~/shared/lib/json-shape'
import type {
  Definition,
  Sense,
  TranslateAnswer,
  TranslateRequest,
  WordAnswer,
  WordRequest,
} from '~/shared/lookup/contract'

export type WordProblem = 'signed_out' | 'not_found' | 'rate' | 'busy' | 'unavailable' | 'network' | 'failed'
export type TranslateProblem =
  | 'signed_out'
  | 'not_found'
  | 'no_key'
  | 'rate'
  | 'key_rejected'
  | 'billing'
  | 'refused'
  | 'busy'
  | 'unreachable'
  | 'network'
  | 'failed'

export type LookupResult<T, P extends string> = { ok: true; value: T } | { ok: false; problem: P; retryAt?: Date }

const WORD_CODES: readonly WordProblem[] = ['signed_out', 'not_found', 'rate', 'busy', 'unavailable']
const TRANSLATE_CODES: readonly TranslateProblem[] = [
  'signed_out',
  'not_found',
  'no_key',
  'rate',
  'key_rejected',
  'billing',
  'refused',
  'busy',
  'unreachable',
]

type Json = Record<string, unknown>

function isDefinition(value: unknown): value is Definition {
  return isObject(value) && isString(value.text) && (value.lemma === undefined || isString(value.lemma))
}

function isSense(value: unknown): value is Sense {
  return (
    isObject(value) &&
    isString(value.partOfSpeech) &&
    Array.isArray(value.definitions) &&
    value.definitions.every(isDefinition)
  )
}

function isWordAnswer(body: Json): boolean {
  if (body.state === 'not-found') return body.searchUrl === undefined || isString(body.searchUrl)
  if (body.state === 'ambiguous') return isString(body.title) && isString(body.url)
  if (body.state !== 'found' || !isString(body.url)) return false
  if (body.source === 'dictionary')
    return (
      isString(body.term) &&
      isString(body.language) &&
      isString(body.languageName) &&
      typeof body.otherLanguage === 'boolean' &&
      Array.isArray(body.senses) &&
      body.senses.every(isSense)
    )
  if (body.source === 'wikipedia')
    return isString(body.title) && isString(body.extract) && (body.description === null || isString(body.description))
  return false
}

export function wordAnswerOf(body: Json): WordAnswer | undefined {
  return isWordAnswer(body) ? (body as WordAnswer) : undefined
}

async function send<T, P extends string>(
  path: string,
  request: unknown,
  codes: readonly P[],
  pick: (body: Json) => T | undefined,
): Promise<LookupResult<T, P | 'network' | 'failed'>> {
  let response: Response
  try {
    response = await post(path, request)
  } catch {
    return { ok: false, problem: 'network' }
  }
  const body = await response.json().catch(() => null)
  if (!isObject(body)) return { ok: false, problem: 'failed' }
  if (response.ok) {
    const value = pick(body)
    return value === undefined ? { ok: false, problem: 'failed' } : { ok: true, value }
  }
  const code = codes.find((c) => c === body.error)
  if (!code) return { ok: false, problem: 'failed' }
  const retryAt = code === 'rate' && isString(body.retryAt) ? new Date(body.retryAt) : null
  return retryAt && !Number.isNaN(retryAt.getTime())
    ? { ok: false, problem: code, retryAt }
    : { ok: false, problem: code }
}

export function lookUpWord(request: WordRequest): Promise<LookupResult<WordAnswer, WordProblem>> {
  return send('/account/lookup/word', request, WORD_CODES, wordAnswerOf)
}

export function translate(request: TranslateRequest): Promise<LookupResult<TranslateAnswer, TranslateProblem>> {
  return send('/account/lookup/translate', request, TRANSLATE_CODES, (body) =>
    isString(body.translation) && isString(body.model)
      ? { translation: body.translation, model: body.model }
      : undefined,
  )
}
