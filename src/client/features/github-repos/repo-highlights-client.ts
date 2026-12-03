import { type ChangeResult, post } from '~/client/lib/post'
import type { RepoHighlightView } from '~/shared/github-repos/highlights'
import { repoPath } from '~/shared/github-repos/links'
import type { HighlightColor } from '~/shared/highlights/colors'

/** Why a change to a repository highlight didn't happen, as the endpoints answer it. */
export type RepoHighlightProblem =
  | 'quota-repo'
  | 'quota-user'
  | 'changed'
  | 'signed_out'
  | 'not_found'
  | 'invalid'
  | 'failed'

export interface RepoHighlightRequest {
  path: string
  commit: string
  start: number
  end: number
  text: string
  prefix: string
  suffix: string
  color: HighlightColor
}

const CODES: readonly RepoHighlightProblem[] = ['changed', 'signed_out', 'not_found', 'invalid']

const highlightOf = (body: Record<string, unknown>) =>
  body.highlight && typeof body.highlight === 'object' ? (body.highlight as RepoHighlightView) : undefined

async function send<T>(
  path: string,
  body: unknown,
  pick: (body: Record<string, unknown>) => T | undefined,
): Promise<ChangeResult<T, RepoHighlightProblem>> {
  let response: Response
  let answer: Record<string, unknown>
  try {
    response = await post(path, body)
    const json: unknown = await response.json().catch(() => ({}))
    answer = typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : {}
  } catch {
    return { ok: false, problem: 'failed' }
  }
  if (response.ok) {
    const value = pick(answer)
    return value === undefined ? { ok: false, problem: 'failed' } : { ok: true, value }
  }
  if (answer.error === 'quota') return { ok: false, problem: answer.scope === 'user' ? 'quota-user' : 'quota-repo' }
  return { ok: false, problem: CODES.find((c) => c === answer.error) ?? 'failed' }
}

const highlightsPath = (repoId: string) => `${repoPath(repoId)}/highlights`

export function createRepoHighlight(
  repoId: string,
  request: RepoHighlightRequest,
): Promise<ChangeResult<RepoHighlightView, RepoHighlightProblem>> {
  return send(highlightsPath(repoId), request, highlightOf)
}

export function updateRepoHighlight(
  repoId: string,
  id: string,
  change: { color?: HighlightColor; note?: string | null },
): Promise<ChangeResult<RepoHighlightView, RepoHighlightProblem>> {
  return send(`${highlightsPath(repoId)}/${encodeURIComponent(id)}`, { intent: 'update', ...change }, highlightOf)
}

export function deleteRepoHighlight(repoId: string, id: string): Promise<ChangeResult<true, RepoHighlightProblem>> {
  return send(`${highlightsPath(repoId)}/${encodeURIComponent(id)}`, { intent: 'delete' }, (b) =>
    b.ok === true ? true : undefined,
  )
}
