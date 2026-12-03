import '@tanstack/react-start/server-only'
import { MAX_REPO_HIGHLIGHTS_PER_REPO, MAX_REPO_HIGHLIGHTS_PER_USER } from '../../shared/github-repos/highlights.ts'
import { isUuid } from '../../shared/uuid.ts'
import type { Db, Pool } from '../db.ts'

export const isRepoHighlightId = isUuid

export interface RepoHighlightRow {
  id: string
  path: string
  commit: string
  start: number
  end: number
  exact: string
  prefix: string
  suffix: string
  color: string
  note: string | null
  createdAt: Date
  updatedAt: Date
}

/** A highlight to make; `id` when the browser chose it, so the same create sent again makes one highlight. */
export type NewRepoHighlight = Omit<RepoHighlightRow, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }

interface Raw {
  id: string
  path: string
  commit_sha: string
  start_offset: number
  end_offset: number
  exact: string
  prefix: string
  suffix: string
  color: string
  note: string | null
  created_at: Date
  updated_at: Date
}

const COLUMNS = [
  'id',
  'path',
  'commit_sha',
  'start_offset',
  'end_offset',
  'exact',
  'prefix',
  'suffix',
  'color',
  'note',
  'created_at',
  'updated_at',
] as const

const toRow = (raw: Raw): RepoHighlightRow => ({
  id: raw.id,
  path: raw.path,
  commit: raw.commit_sha,
  start: raw.start_offset,
  end: raw.end_offset,
  exact: raw.exact,
  prefix: raw.prefix,
  suffix: raw.suffix,
  color: raw.color,
  note: raw.note,
  createdAt: raw.created_at,
  updatedAt: raw.updated_at,
})

export type RepoCreateResult =
  | { row: RepoHighlightRow; created: boolean }
  | 'missing'
  | 'limit-repo'
  | 'limit-user'
  | 'taken'

export interface RepoHighlightLimits {
  perRepo: number
  perUser: number
}

const LIMITS: RepoHighlightLimits = { perRepo: MAX_REPO_HIGHLIGHTS_PER_REPO, perUser: MAX_REPO_HIGHLIGHTS_PER_USER }

/**
 * Makes a highlight in one of the reader's repositories, under the reader's row lock, as `insertCapped` does for
 * books, so parallel creates can't both take the last place: `'missing'` when the repository isn't theirs, the
 * highlight already there when `id` is one of theirs in it, `'taken'` when another holds `id`, and otherwise the
 * per-repository cap before the per-reader one.
 */
export function createRepoHighlight(
  pool: Pool,
  userId: number,
  repoId: string,
  highlight: NewRepoHighlight,
  limits: RepoHighlightLimits = LIMITS,
): Promise<RepoCreateResult> {
  return pool.begin(async (tx): Promise<RepoCreateResult> => {
    await tx`select id from users where id = ${userId} for update`
    const [repo] = await tx`select id from github_repos where id = ${repoId} and user_id = ${userId}`
    if (!repo) return 'missing'
    const { id } = highlight
    const existing = async () => {
      if (id === undefined) return null
      const [found] = await tx<Raw[]>`
        select ${tx(COLUMNS)} from repo_highlights where id = ${id} and user_id = ${userId} and repo_id = ${repoId}`
      return found ? { row: toRow(found), created: false } : null
    }
    const already = await existing()
    if (already) return already
    const [counts] = await tx<{ in_repo: string; in_all: string }[]>`
      select count(*) filter (where repo_id = ${repoId}) as in_repo, count(*) as in_all
      from repo_highlights where user_id = ${userId}`
    if (Number(counts?.in_repo ?? 0) >= limits.perRepo) return 'limit-repo'
    if (Number(counts?.in_all ?? 0) >= limits.perUser) return 'limit-user'
    const values = {
      ...(id === undefined ? {} : { id }),
      user_id: userId,
      repo_id: repoId,
      path: highlight.path,
      commit_sha: highlight.commit,
      start_offset: highlight.start,
      end_offset: highlight.end,
      exact: highlight.exact,
      prefix: highlight.prefix,
      suffix: highlight.suffix,
      color: highlight.color,
      note: highlight.note,
    }
    const [created] = await tx<Raw[]>`
      insert into repo_highlights ${tx(values)} on conflict do nothing returning ${tx(COLUMNS)}`
    if (created) return { row: toRow(created), created: true }
    return (await existing()) ?? 'taken'
  })
}

/** The reader's highlights in one repository, by path and then place in the file. */
export async function listForRepo(db: Db, userId: number, repoId: string): Promise<RepoHighlightRow[]> {
  const rows = await db<Raw[]>`
    select ${db(COLUMNS)} from repo_highlights
    where user_id = ${userId} and repo_id = ${repoId}
    order by path collate "C", start_offset, created_at, id`
  return rows.map(toRow)
}

export async function updateRepoHighlight(
  db: Db,
  userId: number,
  repoId: string,
  id: string,
  change: { color?: string; note?: string | null },
): Promise<RepoHighlightRow | null> {
  if (!isRepoHighlightId(id)) return null
  const [row] = await db<Raw[]>`
    update repo_highlights set
      color = coalesce(${change.color ?? null}, color),
      note = ${change.note === undefined ? db`note` : change.note},
      updated_at = now()
    where id = ${id} and user_id = ${userId} and repo_id = ${repoId}
    returning ${db(COLUMNS)}`
  return row ? toRow(row) : null
}

export async function deleteRepoHighlight(db: Db, userId: number, repoId: string, id: string): Promise<boolean> {
  if (!isRepoHighlightId(id)) return false
  const result = await db`delete from repo_highlights where id = ${id} and user_id = ${userId} and repo_id = ${repoId}`
  return result.count > 0
}
