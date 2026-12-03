import '@tanstack/react-start/server-only'
import {
  MAX_REPO_HIGHLIGHTS_PER_REPO,
  MAX_REPO_HIGHLIGHTS_PER_USER,
  type RepoHighlightView,
} from '../../shared/github-repos/highlights.ts'
import { noStoreJson } from '../auth.ts'
import { isRepoId } from '../github-repos/input.ts'
import { findRepo } from '../github-repos/store.ts'
import { signedInEndpoints, signedInRead } from '../signed-in.ts'
import { parseRepoCreate, parseUpdate } from './input.ts'
import {
  createRepoHighlight,
  deleteRepoHighlight,
  isRepoHighlightId,
  listForRepo,
  updateRepoHighlight,
} from './store.ts'
import { toRepoHighlightView } from './view.ts'

const MAX_CREATE_BYTES = 64 * 1024
const MAX_UPDATE_BYTES = 16 * 1024

export type RepoHighlightErrorCode = 'signed_out' | 'not_found' | 'invalid' | 'changed' | 'quota' | 'failed'

const highlights = signedInEndpoints<RepoHighlightErrorCode>({ maxBytes: MAX_UPDATE_BYTES })
const { fail } = highlights
const notFound = () => fail(404, 'not_found')

/**
 * POST /account/repos/<id>/highlights: highlights a passage of a Markdown file at the commit the page shows, which
 * must be the repository's commit now (else 409 changed). The file isn't fetched: see `parseRepoCreate`.
 */
export const handleRepoHighlightCreate = (request: Request, repoId: string) =>
  highlights.post(
    request,
    {
      log: 'repo highlight create',
      before: () => (isRepoId(repoId) ? undefined : notFound()),
      body: { json: MAX_CREATE_BYTES },
      parse: parseRepoCreate,
    },
    async ({ session, db, input }) => {
      const { userId } = session
      const repo = await findRepo(db, userId, repoId)
      if (!repo) return notFound()
      if (repo.commitSha !== input.commit) return fail(409, 'changed')
      const result = await createRepoHighlight(db, userId, repo.id, {
        id: input.id,
        path: input.path,
        commit: input.commit,
        start: input.start,
        end: input.end,
        exact: input.text,
        prefix: input.prefix,
        suffix: input.suffix,
        color: input.color,
        note: input.note,
      })
      if (result === 'missing') return notFound()
      if (result === 'limit-repo') return fail(409, 'quota', { scope: 'repo', max: MAX_REPO_HIGHLIGHTS_PER_REPO })
      if (result === 'limit-user') return fail(409, 'quota', { scope: 'user', max: MAX_REPO_HIGHLIGHTS_PER_USER })
      if (result === 'taken') return fail(409, 'invalid')
      return noStoreJson(result.created ? 201 : 200, { highlight: toRepoHighlightView(result.row) })
    },
  )

/** POST /account/repos/<id>/highlights/<highlightId>: `{ intent: 'update', color?, note? }` or `{ intent: 'delete' }`. */
export const handleRepoHighlightChange = (request: Request, repoId: string, id: string) =>
  highlights.post(
    request,
    {
      log: 'repo highlight change',
      before: () => (isRepoId(repoId) && isRepoHighlightId(id) ? undefined : notFound()),
      parse: parseUpdate,
    },
    async ({ session, db, input }) => {
      const { userId } = session
      if (input.intent === 'delete')
        return (await deleteRepoHighlight(db, userId, repoId, id)) ? noStoreJson(200, { ok: true }) : notFound()
      const row = await updateRepoHighlight(db, userId, repoId, id, { color: input.color, note: input.note })
      return row ? noStoreJson(200, { highlight: toRepoHighlightView(row) }) : notFound()
    },
  )

export type RepoHighlightsState =
  | { state: 'signed_out' }
  | { state: 'not_found' }
  | { state: 'unavailable' }
  | { state: 'ready'; highlights: RepoHighlightView[] }

/** The reader's highlights in one of their repositories, by path and then place, whatever commit each was made at. */
export const repoHighlightsState = (request: Request, repoId: string): Promise<RepoHighlightsState> =>
  signedInRead(request, 'repo highlights', async ({ session, db }): Promise<RepoHighlightsState> => {
    const repo = await findRepo(db, session.userId, repoId)
    if (!repo) return { state: 'not_found' }
    return { state: 'ready', highlights: (await listForRepo(db, session.userId, repo.id)).map(toRepoHighlightView) }
  })
