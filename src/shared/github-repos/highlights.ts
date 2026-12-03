import type { HighlightColor } from '../highlights/colors.ts'

/** The most highlights a reader keeps in one repository, and in all their repositories. */
export const MAX_REPO_HIGHLIGHTS_PER_REPO = 1_000
export const MAX_REPO_HIGHLIGHTS_PER_USER = 10_000

/**
 * A passage a reader highlighted in a repository's Markdown file. Its anchor is `start` and `end` in the text of the
 * file's rendered preview at `commit` (as `mdText` reads it), with the passage and up to 32 units either side, so the
 * browser can find it again after a refresh moves the commit.
 */
export interface RepoHighlightView {
  id: string
  path: string
  commit: string
  start: number
  end: number
  text: string
  prefix: string
  suffix: string
  color: HighlightColor
  note: string | null
  createdAt: string
  updatedAt: string
}
