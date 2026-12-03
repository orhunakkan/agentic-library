import {
  type CollectionState,
  type Entry,
  itemsUnder,
  type NamedLoadAnswer,
  OptimisticCollection,
} from '~/client/lib/optimistic-collection'
import type { ChangeResult } from '~/client/lib/post'
import {
  MAX_REPO_HIGHLIGHTS_PER_REPO,
  MAX_REPO_HIGHLIGHTS_PER_USER,
  type RepoHighlightView,
} from '~/shared/github-repos/highlights'
import { contextAt, resolve } from '~/shared/highlights/anchor'
import { DEFAULT_COLOR, type HighlightColor } from '~/shared/highlights/colors'
import { compareCodeUnits } from '~/shared/lib/natural-order'
import type { RepoHighlightProblem, RepoHighlightRequest } from './repo-highlights-client'

export type RepoHighlightItem = Entry<RepoHighlightView>

const count = (n: number) => n.toLocaleString('en-US')

export const REPO_HIGHLIGHT_PROBLEM_TEXT: Record<RepoHighlightProblem, string> = {
  'quota-repo': `You’ve reached ${count(MAX_REPO_HIGHLIGHTS_PER_REPO)} highlights in this repository.`,
  'quota-user': `You’ve reached ${count(MAX_REPO_HIGHLIGHTS_PER_USER)} highlights in repositories.`,
  changed: 'This repository was refreshed on another device. Reload the page to highlight.',
  signed_out: 'You’ve been signed out. Sign in to keep highlights.',
  not_found: 'That highlight was already deleted.',
  invalid: 'Couldn’t highlight that passage.',
  failed: 'Couldn’t save that. Try again.',
}

/** A passage to highlight: where it is in the text of a file's rendered preview at `commit`, and the text around it. */
export type NewRepoHighlight = Omit<RepoHighlightRequest, 'color'>

/** Anchors the passage from `start` to `end` of a file's preview `text`, as `contextAt` does for book pages. */
export function newRepoHighlight(
  path: string,
  commit: string,
  text: string,
  start: number,
  end: number,
): NewRepoHighlight {
  const { exact, prefix, suffix } = contextAt(text, start, end)
  return { path, commit, start, end, text: exact, prefix, suffix }
}

type Change = { color?: HighlightColor; note?: string | null }

export interface RepoHighlightDeps {
  load: (repoId: string) => Promise<NamedLoadAnswer<'highlights', RepoHighlightView>>
  create: (
    repoId: string,
    request: RepoHighlightRequest,
  ) => Promise<ChangeResult<RepoHighlightView, RepoHighlightProblem>>
  update: (repoId: string, id: string, change: Change) => Promise<ChangeResult<RepoHighlightView, RepoHighlightProblem>>
  remove: (repoId: string, id: string) => Promise<ChangeResult<true, RepoHighlightProblem>>
  toast: (text: string) => void
}

/** The reader's highlights in one repository, and the colour the next one is made in. */
export class RepoHighlightList extends OptimisticCollection<
  RepoHighlightView,
  RepoHighlightRequest,
  RepoHighlightProblem,
  { color: HighlightColor }
> {
  constructor(
    repoId: string,
    private readonly deps: RepoHighlightDeps,
    state: CollectionState,
  ) {
    super(
      {
        load: () => itemsUnder('highlights', deps.load(repoId)),
        create: (request) => deps.create(repoId, request),
        update: (id, change) => deps.update(repoId, id, change),
        remove: (id) => deps.remove(repoId, id),
        removed: () => deps.toast('Highlight deleted'),
        draft: (request, key) => {
          const now = new Date().toISOString()
          return { ...request, id: key, note: null, createdAt: now, updatedAt: now }
        },
        refused: (problem) => deps.toast(REPO_HIGHLIGHT_PROBLEM_TEXT[problem]),
        settle: (shown, saved) => ({ ...saved, color: shown.color, note: shown.note }),
      },
      state,
      { color: DEFAULT_COLOR },
    )
  }

  /** Shows the new highlight at once, in the current colour, and returns the key it is shown by. */
  create(input: NewRepoHighlight): string {
    return this.add({ ...input, color: this.snapshot.color }).key
  }

  recolor(key: string, color: HighlightColor): void {
    this.extend({ color })
    void this.update(key, { color })
  }

  async saveNote(key: string, note: string): Promise<boolean> {
    const text = note.trim()
    const ok = await this.update(key, { note: text || null })
    if (ok) this.deps.toast('Note saved')
    return ok
  }
}

/** Where a highlight is in the open file's text now, or null when its passage isn't there. */
export type Placed = { start: number; end: number } | null

/**
 * Places the highlights of `path` in the text of its preview as the page shows it now, by `resolve`, as one page whose
 * chapter is the path: where it was made, or where its passage moved after a refresh.
 */
export function placeInFile(items: readonly RepoHighlightItem[], path: string, text: string): Map<string, Placed> {
  const page = { chapterIndex: 0, chapterTitle: path, chapterSlug: path, page: 1, href: '', label: path, text }
  const placed = new Map<string, Placed>()
  for (const item of items) {
    if (item.path !== path) continue
    const found = resolve({ ...item, chapter: path, page: 1, exact: item.text }, [page])
    placed.set(item.key, found.status === 'missing' ? null : { start: found.start, end: found.end })
  }
  return placed
}

/** A highlight in the list: found in this version, or made at an earlier commit in a file not opened since. */
export interface ListedHighlight {
  item: RepoHighlightItem
  status: 'here' | 'earlier'
}

/**
 * The Highlights tab's groups: each file's highlights, in path order and then by place, and apart those whose passage
 * isn't in the version the page shows. Only the files opened are checked; a highlight made at `commit` is found.
 */
export function highlightGroups(
  items: readonly RepoHighlightItem[],
  commit: string,
  placed: ReadonlyMap<string, Placed>,
): { files: { path: string; items: ListedHighlight[] }[]; missing: RepoHighlightItem[] } {
  const missing: RepoHighlightItem[] = []
  const byPath = new Map<string, (ListedHighlight & { at: number })[]>()
  for (const item of items) {
    const where = placed.get(item.key)
    if (where === null) {
      missing.push(item)
      continue
    }
    const status = where || item.commit === commit ? 'here' : 'earlier'
    const list = byPath.get(item.path) ?? []
    list.push({ item, status, at: where?.start ?? item.start })
    byPath.set(item.path, list)
  }
  const files = [...byPath]
    .sort(([a], [b]) => compareCodeUnits(a, b))
    .map(([path, listed]) => ({
      path,
      items: listed.sort((a, b) => a.at - b.at).map(({ item, status }) => ({ item, status })),
    }))
  return { files, missing }
}
