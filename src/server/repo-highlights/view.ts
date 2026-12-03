import '@tanstack/react-start/server-only'
import type { RepoHighlightView } from '../../shared/github-repos/highlights.ts'
import { knownColor } from '../../shared/highlights/colors.ts'
import type { RepoHighlightRow } from './store.ts'

export const toRepoHighlightView = (row: RepoHighlightRow): RepoHighlightView => ({
  id: row.id,
  path: row.path,
  commit: row.commit,
  start: row.start,
  end: row.end,
  text: row.exact,
  prefix: row.prefix,
  suffix: row.suffix,
  color: knownColor(row.color),
  note: row.note,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
})
