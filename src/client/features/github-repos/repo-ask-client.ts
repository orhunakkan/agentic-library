import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { AskEvent } from '~/shared/ask/events'
import type { ThreadCitation, ThreadTurn } from '~/shared/ask/thread'
import type { AiProvider } from '~/shared/lib/ai-models'
import { isObject } from '~/shared/lib/json-shape'
import { citationMarker, cleanModelText } from '../ask/answer-format'
import { ASK_REFUSALS, type AskProblem, readEvents } from '../ask/ask-client'
import { failureMessage } from '../ask/ask-problems'
import { STREAM_ERRORS } from '../ask/use-ask'
import { repoProblemMessage } from './repo-messages'
import { repoHref } from './repos-client'

/** A question about a repository: the file or folder open (null for the root), and the conversation so far. */
export interface RepoAskRequest {
  path: string | null
  question: string
  quote: string | null
  history: { role: 'user' | 'assistant'; text: string }[]
}

/** Ask's problems, and GitHub busy or unavailable, which only a repository question meets. */
export type RepoAskProblem = AskProblem | 'github_busy' | 'github_unavailable'

export type RepoAskResult =
  | { ok: true; events: AsyncGenerator<AskEvent> }
  | { ok: false; problem: RepoAskProblem; retryAt?: string }

const GITHUB: Record<string, RepoAskProblem> = { busy: 'github_busy', unavailable: 'github_unavailable' }

/** Sends a question to POST /account/repos/<id>/ask, and answers its streamed events or the refusal. */
export async function sendRepoQuestion(
  repoId: string,
  request: RepoAskRequest,
  signal: AbortSignal,
): Promise<RepoAskResult> {
  const response = await fetch(`${repoHref(repoId)}/ask`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  })
  if (response.ok && response.body) return { ok: true, events: readEvents(response.body) }
  const body: unknown = await response.json().catch(() => ({}))
  const { error, retryAt }: Record<string, unknown> = isObject(body) ? body : {}
  const problem = GITHUB[String(error)] ?? ASK_REFUSALS.find((p) => p === error) ?? 'failed'
  return { ok: false, problem, ...(typeof retryAt === 'string' ? { retryAt } : {}) }
}

export interface RepoAnswer {
  text: string
  citations: ThreadCitation[]
}

/**
 * Reads an answer's events as book Ask does: text cleaned of the model's markers, and each citation as a marker in
 * the text. It answers the problem the stream ended with, or null when it finished.
 */
export async function readAnswer(
  events: AsyncIterable<AskEvent>,
  onChange: (answer: RepoAnswer) => void,
): Promise<{ answer: RepoAnswer; problem: RepoAskProblem | null }> {
  const answer: RepoAnswer = { text: '', citations: [] }
  for await (const event of events) {
    switch (event.type) {
      case 'text':
        answer.text += cleanModelText(event.text)
        break
      case 'citation':
        answer.text += citationMarker(answer.citations.length)
        answer.citations.push({ pageHref: event.pageHref, label: event.label, citedText: event.citedText })
        break
      case 'error':
        return { answer, problem: Object.hasOwn(STREAM_ERRORS, event.code) ? STREAM_ERRORS[event.code] : 'failed' }
      case 'done':
        return { answer, problem: event.stop === 'refusal' ? 'refusal' : null }
    }
    onChange({ text: answer.text, citations: [...answer.citations] })
  }
  return { answer, problem: 'failed' }
}

/**
 * What the panel says for a problem: GitHub's as the repository page words them, the rest as Ask words them, with a
 * time to try again written as `locale` writes one.
 */
export function repoAskMessage(
  problem: RepoAskProblem,
  provider: AiProvider,
  retryAt?: string,
  locale?: string,
): MessageDescriptor {
  if (problem === 'github_busy') return repoProblemMessage('busy', retryAt, { locale })
  if (problem === 'github_unavailable') return repoProblemMessage('unavailable')
  if (problem === 'no_key' && provider === 'compatible')
    return msg`Ask about a repository works with a Claude, GPT or Gemini model. Choose one on the API keys page.`
  return failureMessage(problem, retryAt, null, provider, locale)
}

/** Each repository's conversation, kept in memory only: answers go stale with the next refresh. */
const threads = new Map<string, readonly ThreadTurn[]>()

export const repoThread = (repoId: string): readonly ThreadTurn[] => threads.get(repoId) ?? []

export function setRepoThread(repoId: string, turns: readonly ThreadTurn[]): void {
  threads.set(repoId, turns)
}
