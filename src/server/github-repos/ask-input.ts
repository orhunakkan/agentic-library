import { isObject, only } from '../../shared/lib/json-shape.ts'
import { type AskTurn, parseHistory, parseQuestionAndQuote } from '../ask/input.ts'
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
  const asked = parseQuestionAndQuote(value)
  if (!asked) return null
  const history = parseHistory(value.history ?? [])
  if (!history) return null
  return { path, question: asked.question, quote: asked.quote || null, history }
}
