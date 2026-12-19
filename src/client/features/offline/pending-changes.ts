import { msg } from '@lingui/core/macro'
import {
  type BookmarkProblem,
  type BookmarkResult,
  createBookmark,
  deleteBookmark,
} from '~/client/features/bookmarks/bookmarks-client'
import {
  createHighlight,
  deleteHighlight,
  type HighlightChange,
  type HighlightProblem,
  type NewHighlightRequest,
  updateHighlight,
} from '~/client/features/highlights/highlights-client'
import { RETRY_MS } from '~/client/features/sync/outbox'
import type { ChangeResult } from '~/client/lib/post'
import { browserStorage, readItem, writeItem } from '~/client/lib/storage-keys'
import type { BookmarkView } from '~/shared/bookmarks/bookmarks'
import { type PagePosition, parsePosition } from '~/shared/content/position'
import { isHighlightColor } from '~/shared/highlights/colors'
import type { HighlightView } from '~/shared/highlights/group'
import { isHighlightStyle } from '~/shared/highlights/styles'
import { parseTags } from '~/shared/highlights/tags'
import { isObject, isString } from '~/shared/lib/json-shape'
import { isBookmarkView, isHighlightView, isNote, withDefaults } from './marks-store'

/** Where the queue is kept in `localStorage`. */
export const PENDING_KEY = 'offline-changes'

/** The most changes the queue holds; past it, a change made offline is refused. */
export const MAX_PENDING_CHANGES = 500

export const QUEUE_FULL = msg`Too many changes are waiting to be saved. Go online to save them.`

/**
 * A change made offline, waiting to be sent. `view` is what the reader saw, so the list can show it offline. A
 * highlight's id is made in the browser; a bookmark made offline is shown under `key` until the server gives it an
 * id. A bookmark delete keeps the bookmark's page (`page`, its href), so bookmarking that page again cancels it.
 */
export type PendingChange =
  | {
      kind: 'highlight-create'
      id: string
      book: string
      request: NewHighlightRequest
      view: HighlightView
      at: number
    }
  | { kind: 'highlight-update'; id: string; book: string; change: HighlightChange; at: number }
  | { kind: 'highlight-delete'; id: string; book: string; at: number }
  | { kind: 'bookmark-create'; key: string; book: string; position: PagePosition; view: BookmarkView; at: number }
  | { kind: 'bookmark-delete'; id: string; book: string; page: string | null; at: number }

/** Which change is meant, by its kind, what it is about and when it was made. */
interface ChangeKey {
  kind: PendingChange['kind']
  subject: string
  at: number
}

interface Stored {
  v: 1
  account: string
  changes: PendingChange[]
  /**
   * The change a tab is sending, kept with the queue so no tab folds another change into it or drops it: the server
   * may already have it.
   */
  sending?: ChangeKey
}

/** What adding a change came to: kept, refused as too many, or the queued delete of bookmark `restored` cancelled. */
export type AddAnswer = 'ok' | 'full' | { restored: string }

/** The clients the queue sends with: the ones the reader uses online. */
export interface PendingSenders {
  createHighlight: (request: NewHighlightRequest) => Promise<ChangeResult<HighlightView, HighlightProblem>>
  updateHighlight: (id: string, change: HighlightChange) => Promise<ChangeResult<HighlightView, HighlightProblem>>
  deleteHighlight: (id: string) => Promise<ChangeResult<true, HighlightProblem>>
  createBookmark: (request: {
    book: string
    position: PagePosition
  }) => Promise<BookmarkResult<{ bookmark: BookmarkView; created: boolean }>>
  deleteBookmark: (id: string) => Promise<BookmarkResult<true>>
}

export type PendingProblem = HighlightProblem | BookmarkProblem

export interface Refusal {
  change: PendingChange
  problem: PendingProblem
}

/**
 * What a drain came to: how many changes the server took, which it refused, how many are still queued (whoever they
 * belong to), and when to try again.
 */
export interface DrainAnswer {
  sent: number
  refused: Refusal[]
  left: number
  /** How long to wait before draining again, after a send that failed; null otherwise. */
  retryInMs: number | null
  /** The books whose changes the server answered, sent or refused, once each, whose kept lists are now out of date. */
  books: string[]
}

/** One book's changes still waiting, as a list lays them over the book's snapshot. */
export interface PendingMarks {
  highlights: { created: HighlightView[]; changed: Map<string, HighlightChange>; deleted: Set<string> }
  bookmarks: { created: BookmarkView[]; deleted: Set<string> }
}

export interface PendingQueue {
  /** The account the queued changes were made as, or null when none are queued. */
  account: () => string | null
  add: (account: string, change: PendingChange) => AddAnswer
  pendingFor: (book: string, account: string) => PendingMarks
  count: () => number
  forget: () => void
  drain: (account: string, senders: PendingSenders) => Promise<DrainAnswer>
}

const isTagsOrNone = (value: unknown) => value === undefined || parseTags(value) !== null

const isStyleOrNone = (value: unknown) => value === undefined || isHighlightStyle(value)

const isHighlightRequest = (value: unknown): value is NewHighlightRequest =>
  isObject(value) &&
  isString(value.book) &&
  parsePosition(value.position) !== null &&
  Number.isInteger(value.start) &&
  Number.isInteger(value.end) &&
  isString(value.text) &&
  isHighlightColor(value.color) &&
  isStyleOrNone(value.style) &&
  (value.note === undefined || isNote(value.note)) &&
  isTagsOrNone(value.tags)

const isHighlightChange = (value: unknown): value is HighlightChange =>
  isObject(value) &&
  (value.color === undefined || isHighlightColor(value.color)) &&
  isStyleOrNone(value.style) &&
  (value.note === undefined || isNote(value.note)) &&
  isTagsOrNone(value.tags)

function isChange(value: unknown): value is PendingChange {
  if (!isObject(value) || !isString(value.book) || typeof value.at !== 'number') return false
  switch (value.kind) {
    case 'highlight-create':
      return isString(value.id) && isHighlightRequest(value.request) && isHighlightView(value.view)
    case 'highlight-update':
      return isString(value.id) && isHighlightChange(value.change)
    case 'highlight-delete':
      return isString(value.id)
    case 'bookmark-create':
      return isString(value.key) && parsePosition(value.position) !== null && isBookmarkView(value.view)
    case 'bookmark-delete':
      return isString(value.id) && isNote(value.page)
    default:
      return false
  }
}

/** The stored queue, checked; null when there is none or it isn't one. A change of a shape it doesn't know is left out. */
function parseStored(text: string | null): Stored | null {
  if (text === null) return null
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (!isObject(value) || value.v !== 1 || !isString(value.account) || !Array.isArray(value.changes)) return null
  const changes = value.changes
    .filter(isChange)
    .map((change) => (change.kind === 'highlight-create' ? { ...change, view: withDefaults(change.view) } : change))
  const stored: Stored = { v: 1, account: value.account, changes }
  const { sending } = value
  if (isObject(sending) && isString(sending.kind) && isString(sending.subject) && typeof sending.at === 'number') {
    stored.sending = { kind: sending.kind as ChangeKey['kind'], subject: sending.subject, at: sending.at }
  }
  return stored
}

/** The id a change is about: a bookmark made offline goes by its key. */
const subjectOf = (change: PendingChange) => (change.kind === 'bookmark-create' ? change.key : change.id)

const keyOf = (change: PendingChange): ChangeKey => ({ kind: change.kind, subject: subjectOf(change), at: change.at })

const isSame = (change: PendingChange, key: ChangeKey) =>
  change.kind === key.kind && subjectOf(change) === key.subject && change.at === key.at

const merged = (a: HighlightChange, b: HighlightChange): HighlightChange => ({ ...a, ...b })

type HighlightCreateChange = Extract<PendingChange, { kind: 'highlight-create' }>
type HighlightUpdateChange = Extract<PendingChange, { kind: 'highlight-update' }>
type FoldResult = { changes: PendingChange[]; answer: 'ok' | { restored: string } }

/** Folds an offline edit into the queued create of the same highlight so both reach the server as one create. */
function applyUpdateToCreate(creating: HighlightCreateChange, change: HighlightUpdateChange): HighlightCreateChange {
  const { request, view } = creating
  const { color, style, note, tags } = merged(
    { color: request.color, style: request.style, note: request.note, tags: request.tags },
    change.change,
  )
  const updatedAt = new Date(change.at).toISOString()
  return {
    ...creating,
    request: {
      ...request,
      color: color ?? request.color,
      note: note ?? null,
      ...(style ? { style } : {}),
      ...(tags ? { tags } : {}),
    },
    view: {
      ...view,
      color: color ?? view.color,
      style: style ?? view.style,
      note: note ?? null,
      tags: tags ?? view.tags,
      updatedAt,
    },
  }
}

/** Folds a highlight update into an earlier open create or update of the same highlight, or appends it. */
function foldHighlightUpdate(
  out: PendingChange[],
  change: HighlightUpdateChange,
  indexOf: (match: (queued: PendingChange) => boolean) => number,
): FoldResult {
  const created = indexOf((queued) => queued.kind === 'highlight-create' && queued.id === change.id)
  const creating = out[created]
  if (creating?.kind === 'highlight-create') {
    out[created] = applyUpdateToCreate(creating, change)
    return { changes: out, answer: 'ok' }
  }
  const updated = indexOf((queued) => queued.kind === 'highlight-update' && queued.id === change.id)
  const updating = out[updated]
  if (updating?.kind === 'highlight-update') {
    out[updated] = { ...updating, change: merged(updating.change, change.change), at: change.at }
    return { changes: out, answer: 'ok' }
  }
  return { changes: [...out, change], answer: 'ok' }
}

/**
 * `changes` with `change` folded in, and what that came to. `sending` is a change on its way to the server, which is
 * never folded into or dropped, since the server may already have it.
 */
function fold(changes: readonly PendingChange[], change: PendingChange, sending: ChangeKey | undefined): FoldResult {
  const open = (queued: PendingChange) => sending === undefined || !isSame(queued, sending)
  const out = [...changes]
  const indexOf = (match: (queued: PendingChange) => boolean) =>
    out.findIndex((queued) => queued.book === change.book && open(queued) && match(queued))

  switch (change.kind) {
    case 'highlight-create':
      return { changes: [...out, change], answer: 'ok' }
    case 'highlight-update':
      return foldHighlightUpdate(out, change, indexOf)
    case 'highlight-delete': {
      const created = indexOf((queued) => queued.kind === 'highlight-create' && queued.id === change.id)
      if (created >= 0) {
        out.splice(created, 1)
        return { changes: out, answer: 'ok' }
      }
      const kept = out.filter(
        (queued) => !(queued.kind === 'highlight-update' && queued.id === change.id && open(queued)),
      )
      return { changes: [...kept, change], answer: 'ok' }
    }
    case 'bookmark-delete': {
      const created = indexOf((queued) => queued.kind === 'bookmark-create' && queued.key === change.id)
      if (created >= 0) {
        out.splice(created, 1)
        return { changes: out, answer: 'ok' }
      }
      return { changes: [...out, change], answer: 'ok' }
    }
    case 'bookmark-create': {
      const page = change.view.place?.pageHref
      const deleted = indexOf(
        (queued) => queued.kind === 'bookmark-delete' && page !== undefined && queued.page === page,
      )
      const deleting = out[deleted]
      if (deleting?.kind === 'bookmark-delete') {
        out.splice(deleted, 1)
        return { changes: out, answer: { restored: deleting.id } }
      }
      return { changes: [...out, change], answer: 'ok' }
    }
  }
}

type Sent = ChangeResult<unknown, PendingProblem>

function send(change: PendingChange, senders: PendingSenders): Promise<Sent> {
  switch (change.kind) {
    case 'highlight-create':
      return senders.createHighlight({ ...change.request, id: change.id })
    case 'highlight-update':
      return senders.updateHighlight(change.id, change.change)
    case 'highlight-delete':
      return senders.deleteHighlight(change.id)
    case 'bookmark-create':
      return senders.createBookmark({ book: change.book, position: change.position })
    case 'bookmark-delete':
      return senders.deleteBookmark(change.id)
  }
}

/**
 * What a send came to: done, refused for good, worth trying again, or stopped because the reader was signed out.
 * Not finding what an update or delete is about means it's already gone; not finding a create's book is a refusal.
 */
function outcomeOf(change: PendingChange, result: Sent): 'done' | 'refused' | 'retry' | 'stop' {
  if (result.ok) return 'done'
  if (result.problem === 'failed') return 'retry'
  if (result.problem === 'signed_out') return 'stop'
  if (result.problem === 'not_found' && !change.kind.endsWith('-create')) return 'done'
  return 'refused'
}

/** Drops `sent` from `changes` and gives a bookmark made offline its server id in any delete queued for it. */
function settleChanges(changes: readonly PendingChange[], sent: PendingChange, result: Sent): PendingChange[] {
  const serverId =
    sent.kind === 'bookmark-create' && result.ok ? (result.value as { bookmark: BookmarkView }).bookmark.id : null
  const sentKey = keyOf(sent)
  return changes.flatMap((queued): PendingChange[] => {
    if (isSame(queued, sentKey)) return []
    if (serverId !== null && queued.kind === 'bookmark-delete' && queued.id === subjectOf(sent)) {
      return [{ ...queued, id: serverId }]
    }
    return [queued]
  })
}

/** Collects `book`'s queued highlights and bookmarks in queue order, ready to lay over the book's snapshot. */
function collectPendingMarks(changes: readonly PendingChange[], book: string): PendingMarks {
  const marks: PendingMarks = {
    highlights: { created: [], changed: new Map(), deleted: new Set() },
    bookmarks: { created: [], deleted: new Set() },
  }
  for (const change of changes) {
    if (change.book !== book) continue
    switch (change.kind) {
      case 'highlight-create':
        marks.highlights.created.push(change.view)
        break
      case 'highlight-update': {
        const before = marks.highlights.changed.get(change.id) ?? {}
        marks.highlights.changed.set(change.id, merged(before, change.change))
        break
      }
      case 'highlight-delete':
        marks.highlights.deleted.add(change.id)
        break
      case 'bookmark-create':
        marks.bookmarks.created.push(change.view)
        break
      case 'bookmark-delete':
        marks.bookmarks.deleted.add(change.id)
        break
    }
  }
  return marks
}

/** Reads and writes the pending-changes record in `storage`, keeping cross-tab updates safe by re-reading on each step. */
function createPendingStorage(storage: () => Storage | null) {
  const read = () => parseStored(readItem(storage(), PENDING_KEY))

  const forget = () => {
    try {
      storage()?.removeItem(PENDING_KEY)
    } catch {}
  }

  const write = (account: string, changes: PendingChange[], sending?: ChangeKey) => {
    if (changes.length === 0) {
      forget()
      return true
    }
    const stored: Stored = sending ? { v: 1, account, changes, sending } : { v: 1, account, changes }
    return writeItem(storage(), PENDING_KEY, JSON.stringify(stored))
  }

  /** Marks `change` as on its way, or no change when null, keeping what is queued. */
  const markSending = (account: string, change: PendingChange | null) => {
    const there = read()
    if (there?.account === account) write(account, there.changes, change ? keyOf(change) : undefined)
  }

  /** Takes the change sent off the queue, and gives a bookmark made offline its id in any delete queued for it. */
  const settle = (account: string, sent: PendingChange, result: Sent) => {
    const there = read()
    if (there?.account === account) write(account, settleChanges(there.changes, sent, result))
  }

  return { read, forget, write, markSending, settle }
}

/**
 * The changes made offline, kept in `localStorage` so they outlive the tab, and sent once the same account is back
 * online. Every call reads the stored queue afresh, so another page's changes are never lost.
 */
export function createPendingChanges(storage: () => Storage | null): PendingQueue {
  const store = createPendingStorage(storage)
  let failures = 0
  let running: Promise<unknown> = Promise.resolve()

  const add = (account: string, change: PendingChange): AddAnswer => {
    const there = store.read()
    const mine = there?.account === account
    const next = fold(mine ? there.changes : [], change, mine ? there.sending : undefined)
    if (next.changes.length > MAX_PENDING_CHANGES) return 'full'
    return store.write(account, next.changes, mine ? there.sending : undefined) ? next.answer : 'full'
  }

  const drainNow = async (account: string, senders: PendingSenders): Promise<DrainAnswer> => {
    const answer: DrainAnswer = { sent: 0, refused: [], left: 0, retryInMs: null, books: [] }
    for (;;) {
      const there = store.read()
      const next = there?.account === account ? there.changes[0] : undefined
      if (!next) break
      store.markSending(account, next)
      let result: Sent
      try {
        result = await send(next, senders)
      } catch (error) {
        store.markSending(account, null)
        throw error
      }
      const outcome = outcomeOf(next, result)
      if (outcome === 'stop' || outcome === 'retry') store.markSending(account, null)
      if (outcome === 'stop') break
      if (outcome === 'retry') {
        answer.retryInMs = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)] ?? null
        failures++
        break
      }
      failures = 0
      store.settle(account, next, result)
      if (!answer.books.includes(next.book)) answer.books.push(next.book)
      if (outcome === 'done') answer.sent++
      else if (!result.ok) answer.refused.push({ change: next, problem: result.problem })
    }
    answer.left = store.read()?.changes.length ?? 0
    return answer
  }

  const drain = (account: string, senders: PendingSenders): Promise<DrainAnswer> => {
    const draining = running.then(() => drainNow(account, senders))
    running = draining.catch(() => {})
    return draining
  }

  const pendingFor = (book: string, account: string): PendingMarks => {
    const there = store.read()
    return collectPendingMarks(there?.account === account ? there.changes : [], book)
  }

  return {
    account: () => store.read()?.account ?? null,
    add,
    pendingFor,
    count: () => store.read()?.changes.length ?? 0,
    forget: store.forget,
    drain,
  }
}

/** This browser's queue of changes made offline. */
export const pendingChanges: PendingQueue = createPendingChanges(browserStorage)

/** The clients the reader uses online, which the queue sends with. */
export const clientSenders: PendingSenders = {
  createHighlight,
  updateHighlight,
  deleteHighlight,
  createBookmark,
  deleteBookmark,
}

const sentListeners = new Set<() => void>()

/** Calls `listener` each time changes made offline have reached the server; returns what stops it. */
export function onPendingSent(listener: () => void): () => void {
  sentListeners.add(listener)
  return () => sentListeners.delete(listener)
}

/** Tells the open lists that changes made offline reached the server, so each loads again. */
export function announcePendingSent(): void {
  for (const listener of sentListeners) listener()
}
