import type { MessageDescriptor } from '@lingui/core'
import type { Deps as BookmarkDeps } from '~/client/features/bookmarks/bookmark-list'
import type { HighlightDeps } from '~/client/features/highlights/highlight-list'
import type { HighlightChange, NewHighlightRequest } from '~/client/features/highlights/highlights-client'
import { type BookmarkView, pageAnchor } from '~/shared/bookmarks/bookmarks'
import type { PagePosition } from '~/shared/content/position'
import { contextAt } from '~/shared/highlights/anchor'
import type { HighlightView } from '~/shared/highlights/group'
import { type BookPage, bookPages, pageIndexOf } from '~/shared/highlights/page-text'
import { DEFAULT_STYLE } from '~/shared/highlights/styles'
import { readMarks } from './marks-store'
import {
  type AddAnswer,
  type PendingChange,
  type PendingMarks,
  type PendingQueue,
  pendingChanges,
  QUEUE_FULL,
} from './pending-changes'
import { type OfflineEnv, offlineEnv, readCopy } from './store'

const iso = (at: number) => new Date(at).toISOString()

/**
 * A new highlight as the server would show it, placed on the copy's page: 'stale' when the passage isn't there, null
 * when the copy has no such page.
 */
export function highlightViewAt(
  pages: readonly BookPage[],
  request: NewHighlightRequest,
  id: string,
  at: number,
): HighlightView | 'stale' | null {
  const position = pageIndexOf(pages, request.position)
  const page = pages[position]
  if (!page) return null
  if (contextAt(page.text, request.start, request.end).exact !== request.text) return 'stale'
  return {
    id,
    color: request.color,
    style: request.style ?? DEFAULT_STYLE,
    note: request.note ?? null,
    tags: request.tags ?? [],
    text: request.text,
    status: 'ok',
    place: {
      chapterIndex: page.chapterIndex,
      chapterTitle: page.chapterTitle,
      chapter: page.chapterSlug,
      page: page.page,
      pageHref: page.href,
      href: `${page.href}#highlight-${id}`,
      label: page.label,
      position,
      start: request.start,
      end: request.end,
    },
    createdAt: iso(at),
    updatedAt: iso(at),
  }
}

/** A new bookmark as the server would show it, on the copy's page; null when the copy has no such page. */
export function bookmarkViewAt(
  pages: readonly BookPage[],
  position: PagePosition,
  id: string,
  at: number,
): BookmarkView | null {
  const index = pageIndexOf(pages, position)
  const page = pages[index]
  if (!page) return null
  return {
    id,
    status: 'ok',
    opening: pageAnchor(page.text).exact.replace(/\s+/g, ' ').trim(),
    place: {
      chapterIndex: page.chapterIndex,
      chapterTitle: page.chapterTitle,
      chapter: page.chapterSlug,
      page: page.page,
      pageHref: page.href,
      label: page.label,
      position: index,
    },
    createdAt: iso(at),
  }
}

/** `highlight` with a change's color, style, note and tags laid over it: what the change leaves out stays as it was. */
const withChange = (highlight: HighlightView, change: HighlightChange): HighlightView => ({
  ...highlight,
  color: change.color ?? highlight.color,
  style: change.style ?? highlight.style,
  note: change.note === undefined ? highlight.note : change.note,
  tags: change.tags ?? highlight.tags,
})

/**
 * The snapshot's highlights with the queued changes laid over them: creates added, then updates applied and deletes
 * left out, a create's too (a change made while its create was on its way is queued after it).
 */
export function withPendingHighlights(
  snapshot: readonly HighlightView[],
  pending: PendingMarks['highlights'],
): HighlightView[] {
  const shown = new Set(snapshot.map((highlight) => highlight.id))
  return [...snapshot, ...pending.created.filter((highlight) => !shown.has(highlight.id))]
    .filter((highlight) => !pending.deleted.has(highlight.id))
    .map((highlight) => {
      const change = pending.changed.get(highlight.id)
      return change ? withChange(highlight, change) : highlight
    })
}

/** The snapshot's bookmarks with the queued changes laid over them: creates added, removals left out. */
export function withPendingBookmarks(
  snapshot: readonly BookmarkView[],
  pending: PendingMarks['bookmarks'],
): BookmarkView[] {
  return [...snapshot, ...pending.created].filter((bookmark) => !pending.deleted.has(bookmark.id))
}

/** What the offline lists read and write: the copies and snapshots, the queue, the clock and new ids. */
export interface OfflineMarksContext {
  env: OfflineEnv
  queue: PendingQueue
  now: () => number
  newId: () => string
}

const defaultContext = (): OfflineMarksContext => ({
  env: offlineEnv(),
  queue: pendingChanges,
  now: Date.now,
  newId: () => crypto.randomUUID(),
})

/**
 * Queues changes for one book and account, and remembers a refusal because the queue is full, so the list's toast
 * says that in place of its own words.
 */
function offlineBook(book: string, account: string, toast: Say, context: OfflineMarksContext) {
  const { env, queue } = context
  let full = false
  let pages: Promise<BookPage[] | null> | null = null
  return {
    /** The copy's pages, read once. */
    pages: () => {
      pages ??= readCopy(book, env).then((copy) => (copy ? bookPages(copy.content) : null))
      return pages
    },
    snapshot: async () => {
      const marks = await readMarks(book, env)
      return marks?.account === account ? marks : null
    },
    pending: () => queue.pendingFor(book, account),
    add: (change: PendingChange): AddAnswer => {
      const answer = queue.add(account, change)
      full = answer === 'full'
      return answer
    },
    toast: (text: string) => {
      toast(full ? QUEUE_FULL : text)
      full = false
    },
  }
}

/** A toast that takes the list's own words, or the queue's message, which the caller translates. */
export type Say = (text: string | MessageDescriptor) => void

const refused = <P extends string>(problem: P) => ({ ok: false, problem }) as const

/**
 * The highlight list's deps for a downloaded book read offline: it loads the book's snapshot with the queue laid over
 * it, and every change goes to the queue and is answered at once with what the queue holds.
 */
export function offlineHighlightDeps(
  book: string,
  account: string,
  toast: Say,
  context: OfflineMarksContext = defaultContext(),
): HighlightDeps {
  const marks = offlineBook(book, account, toast, context)
  const current = async () => {
    const snapshot = await marks.snapshot()
    return snapshot ? withPendingHighlights(snapshot.highlights, marks.pending().highlights) : null
  }
  return {
    load: async (slug) => {
      const highlights = slug === book ? await current() : null
      return highlights ? { state: 'ready', highlights } : { state: 'unavailable' }
    },
    create: async (request) => {
      const pages = request.book === book ? await marks.pages() : null
      const id = context.newId()
      const at = context.now()
      const view = pages ? highlightViewAt(pages, request, id, at) : null
      if (view === null) return refused('invalid')
      if (view === 'stale') return refused('stale')
      if (marks.add({ kind: 'highlight-create', id, book, request, view, at }) === 'full') return refused('failed')
      return { ok: true, value: view }
    },
    update: async (id, change) => {
      const highlight = (await current())?.find((h) => h.id === id)
      if (!highlight) return refused('not_found')
      const at = context.now()
      if (marks.add({ kind: 'highlight-update', id, book, change, at }) === 'full') return refused('failed')
      return { ok: true, value: { ...withChange(highlight, change), updatedAt: iso(at) } }
    },
    remove: async (id) => {
      if (marks.add({ kind: 'highlight-delete', id, book, at: context.now() }) === 'full') return refused('failed')
      return { ok: true, value: true }
    },
    toast: marks.toast,
  }
}

/**
 * The bookmark list's deps for a downloaded book read offline, as `offlineHighlightDeps` does for highlights. A
 * bookmark made offline goes by a key until the server gives it an id; bookmarking a page whose removal is still
 * queued brings that bookmark back instead.
 */
export function offlineBookmarkDeps(
  book: string,
  account: string,
  toast: Say,
  context: OfflineMarksContext = defaultContext(),
): BookmarkDeps {
  const marks = offlineBook(book, account, toast, context)
  const current = async () => {
    const snapshot = await marks.snapshot()
    return snapshot ? withPendingBookmarks(snapshot.bookmarks, marks.pending().bookmarks) : null
  }
  return {
    load: async (slug) => {
      const bookmarks = slug === book ? await current() : null
      return bookmarks ? { state: 'ready', bookmarks } : { state: 'unavailable' }
    },
    create: async ({ position }) => {
      const pages = await marks.pages()
      const key = `offline-${context.newId()}`
      const at = context.now()
      const view = pages ? bookmarkViewAt(pages, position, key, at) : null
      if (!view) return refused('invalid')
      const added = marks.add({ kind: 'bookmark-create', key, book, position, view, at })
      if (added === 'full') return refused('failed')
      if (added === 'ok') return { ok: true, value: { bookmark: view, created: true } }
      const kept = (await marks.snapshot())?.bookmarks.find((bookmark) => bookmark.id === added.restored)
      return { ok: true, value: { bookmark: kept ?? view, created: false } }
    },
    remove: async (id) => {
      const page = (await current())?.find((bookmark) => bookmark.id === id)?.place?.pageHref ?? null
      if (marks.add({ kind: 'bookmark-delete', id, book, page, at: context.now() }) === 'full') return refused('failed')
      return { ok: true, value: true }
    },
    toast: marks.toast,
  }
}
