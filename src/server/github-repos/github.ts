import '@tanstack/react-start/server-only'
import { encodePath } from '../../shared/github-repos/github-url.ts'
import { KB, MB } from '../../shared/import/limits.ts'
import { getConfig } from '../config.ts'
import { fetchCapped, folioUserAgent } from '../outbound.ts'
import { type ParsedTree, parseCommitSha, parseRateLimit, parseRepo, parseTree, type RepoInfo } from './github-parse.ts'

export type GitHubProblem = 'not-found' | 'empty' | 'busy' | 'unavailable' | 'too-large'
/** A GitHub request that failed, with the time to try again when GitHub gave one. */
export type GitHubFailure = { ok: false; problem: GitHubProblem; retryAt?: Date }
export type GitHubResult<T> = { ok: true; value: T } | GitHubFailure

export interface GitHubOptions {
  fetch?: typeof fetch
}

const TIMEOUT_MS = 8000
const MAX_REDIRECTS = 2
export const MAX_IN_FLIGHT = 6
const REPO_MAX_BYTES = 64 * KB
const SHA_MAX_BYTES = 4 * KB
const TREE_MAX_BYTES = 8 * MB
const DEFAULT_BACKOFF_MS = 60_000
const ETAGS_MAX = 5000
const API_STATUSES = [304, 403, 409, 422, 429] as const
const GITHUB_JSON = 'application/vnd.github+json'

/**
 * GitHub requests in flight (at most 6), when GitHub's rate limit lets requests go again, and each URL's ETag with the
 * sha it named. Two processes: kept per process: the cap bounds this process's sockets, so two send up to twice as many
 * at once; each process learns GitHub's limit from its own refused request; a stale ETag only costs a full answer
 * instead of 304.
 */
let inFlight = 0
let blockedUntil = 0
const etags = new Map<string, { etag: string; sha: string }>()

export function resetGitHub(): void {
  inFlight = 0
  blockedUntil = 0
  etags.clear()
}

export const requestsInFlight = () => inFlight

export function limitedUntil(now = Date.now()): Date | null {
  return blockedUntil > now ? new Date(blockedUntil) : null
}

const repoPath = (owner: string, name: string) => `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`

const sameHost = (base: string) => {
  const b = new URL(base)
  return (target: URL) => target.protocol === b.protocol && target.host === b.host
}

interface Answer {
  status: number
  body: Uint8Array
}

/** Translates a 403 or 429 GitHub response into a busy/unavailable failure and updates the local backoff clock. */
function rateLimitFailure(status: number, headers: Headers): GitHubFailure {
  const limit = parseRateLimit(headers)
  const used = limit.remaining === 0 || limit.retryAt !== null || status === 429
  if (!used) return { ok: false, problem: 'unavailable' }
  const until = limit.retryAt ?? (limit.remaining === 0 ? limit.resetAt : null)
  blockedUntil = Math.max(blockedUntil, until?.getTime() ?? Date.now() + DEFAULT_BACKOFF_MS)
  return { ok: false, problem: 'busy', retryAt: new Date(blockedUntil) }
}

interface ApiRequest {
  shape: string
  maxBytes: number
  accept?: string
  headers?: Record<string, string>
}

async function api(
  path: string,
  { shape, maxBytes, accept = GITHUB_JSON, headers = {} }: ApiRequest,
  options: GitHubOptions,
): Promise<GitHubResult<Answer & { headers: Headers }>> {
  const limited = limitedUntil()
  if (limited) return { ok: false, problem: 'busy', retryAt: limited }
  if (inFlight >= MAX_IN_FLIGHT) return { ok: false, problem: 'busy' }
  const { githubApiBase, githubToken } = getConfig()
  inFlight++
  try {
    const answer = await fetchCapped(`${githubApiBase}${path}`, {
      accept,
      maxBytes,
      timeoutMs: TIMEOUT_MS,
      redirects: MAX_REDIRECTS,
      allowRedirect: sameHost(githubApiBase),
      userAgent: folioUserAgent(),
      headers: {
        'x-github-api-version': '2022-11-28',
        ...(githubToken ? { authorization: `Bearer ${githubToken}` } : {}),
        ...headers,
      },
      passStatuses: API_STATUSES,
      log: { label: 'github', path: () => shape },
      fetch: options.fetch,
    })
    if (!answer.ok) return answer
    if (answer.status === 403 || answer.status === 429) return rateLimitFailure(answer.status, answer.headers)
    return { ok: true, value: answer }
  } finally {
    inFlight--
  }
}

function json(answer: Answer): unknown {
  try {
    return JSON.parse(Buffer.from(answer.body).toString('utf8'))
  } catch {
    return undefined
  }
}

const unavailable = { ok: false, problem: 'unavailable' } as const

function repoAnswer(answer: GitHubResult<Answer>): GitHubResult<RepoInfo> {
  if (!answer.ok) return answer
  if (answer.value.status !== 200) return unavailable
  const repo = parseRepo(json(answer.value))
  if (repo === 'private') return { ok: false, problem: 'not-found' }
  return repo ? { ok: true, value: repo } : unavailable
}

export async function getRepo(
  owner: string,
  name: string,
  options: GitHubOptions = {},
): Promise<GitHubResult<RepoInfo>> {
  return repoAnswer(await api(repoPath(owner, name), { shape: '/repos/:o/:r', maxBytes: REPO_MAX_BYTES }, options))
}

export async function getRepoById(githubId: number, options: GitHubOptions = {}): Promise<GitHubResult<RepoInfo>> {
  return repoAnswer(
    await api(`/repositories/${githubId}`, { shape: '/repositories/:id', maxBytes: REPO_MAX_BYTES }, options),
  )
}

export async function resolveRef(
  owner: string,
  name: string,
  ref: string,
  options: GitHubOptions = {},
): Promise<GitHubResult<string>> {
  const path = `${repoPath(owner, name)}/commits/${encodePath(ref)}`
  const known = etags.get(path)
  const answer = await api(
    path,
    {
      shape: '/repos/:o/:r/commits/:ref',
      accept: 'application/vnd.github.sha',
      maxBytes: SHA_MAX_BYTES,
      headers: known ? { 'if-none-match': known.etag } : undefined,
    },
    options,
  )
  if (!answer.ok) return answer
  const { status } = answer.value
  if (status === 304 && known) return { ok: true, value: known.sha }
  if (status === 422) return { ok: false, problem: 'not-found' }
  if (status === 409) return { ok: false, problem: 'empty' }
  if (status !== 200) return unavailable
  const sha = parseCommitSha(Buffer.from(answer.value.body).toString('utf8'))
  if (!sha) return unavailable
  const etag = answer.value.headers.get('etag')
  if (etag) {
    etags.delete(path)
    etags.set(path, { etag, sha })
    while (etags.size > ETAGS_MAX) etags.delete(etags.keys().next().value as string)
  }
  return { ok: true, value: sha }
}

export async function getTree(
  owner: string,
  name: string,
  sha: string,
  { recursive }: { recursive: boolean },
  options: GitHubOptions = {},
): Promise<GitHubResult<ParsedTree>> {
  const path = `${repoPath(owner, name)}/git/trees/${sha}${recursive ? '?recursive=1' : ''}`
  const answer = await api(path, { shape: '/repos/:o/:r/git/trees/:sha', maxBytes: TREE_MAX_BYTES }, options)
  if (!answer.ok) return answer
  if (answer.value.status === 409) return { ok: false, problem: 'empty' }
  if (answer.value.status !== 200) return unavailable
  const tree = parseTree(json(answer.value))
  return tree ? { ok: true, value: tree } : unavailable
}

export async function getRaw(
  owner: string,
  name: string,
  commit: string,
  path: string,
  maxBytes: number,
  options: GitHubOptions = {},
): Promise<GitHubResult<Uint8Array>> {
  if (inFlight >= MAX_IN_FLIGHT) return { ok: false, problem: 'busy' }
  const { githubRawBase } = getConfig()
  inFlight++
  try {
    const url = `${githubRawBase}/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${commit}/${encodePath(path)}`
    const answer = await fetchCapped(url, {
      accept: '*/*',
      maxBytes,
      timeoutMs: TIMEOUT_MS,
      redirects: MAX_REDIRECTS,
      allowRedirect: sameHost(githubRawBase),
      userAgent: folioUserAgent(),
      log: { label: 'github raw', path: () => '/:o/:r/:commit/:path' },
      fetch: options.fetch,
    })
    return answer.ok ? { ok: true, value: answer.body } : answer
  } finally {
    inFlight--
  }
}
