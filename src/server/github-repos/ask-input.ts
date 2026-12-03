import { codePointCount } from '../../shared/lib/code-point-count.ts'
import { isObject, only } from '../../shared/lib/json-shape.ts'
import { type AskTurn, clean, parseHistory, QUESTION_MAX, QUOTE_MAX } from '../ask/input.ts'
import { parsePath } from './input.ts'

export interface RepoAskInput {
  /** The file or folder the reader has open, or null for the repository's root. */
  path: string | null
  question: string
  quote: string | null
  history: AskTurn[]
}

/** A question about a repository, checked as book Ask checks its question, quote and history. */
export function parseRepoAskInput(value: unknown): RepoAskInput | null {
  if (!isObject(value) || !only(value, ['path', 'question', 'quote', 'history'])) return null
  let path: string | null = null
  if (value.path !== null && value.path !== undefined) {
    if (typeof value.path !== 'string' || value.path === '') return null
    path = parsePath(value.path)
    if (!path) return null
  }
  if (typeof value.question !== 'string') return null
  const question = clean(value.question)
  if (!question || codePointCount(question) > QUESTION_MAX) return null
  if (value.quote !== null && value.quote !== undefined && typeof value.quote !== 'string') return null
  const quote = typeof value.quote === 'string' ? clean(value.quote) : ''
  if (codePointCount(quote) > QUOTE_MAX) return null
  const history = parseHistory(value.history ?? [])
  if (!history) return null
  return { path, question, quote: quote || null, history }
}
