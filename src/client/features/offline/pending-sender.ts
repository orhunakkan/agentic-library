import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { ACCOUNT_KEY } from '~/client/features/sync/local'
import { browserStorage, readItem } from '~/client/lib/storage-keys'
import { MAX_BOOKMARKS_PER_BOOK, MAX_BOOKMARKS_PER_USER } from '~/shared/bookmarks/bookmarks'
import { MAX_HIGHLIGHTS_PER_BOOK, MAX_HIGHLIGHTS_PER_USER } from '~/shared/highlights/limits'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { refreshMarksIfDownloaded } from './marks-store'
import {
  announcePendingSent,
  clientSenders,
  type DrainAnswer,
  type PendingChange,
  type PendingQueue,
  type PendingSenders,
  pendingChanges,
  type Refusal,
} from './pending-changes'
import { serverMarks } from './server-marks'

export interface PendingSenderDeps {
  queue: PendingQueue
  senders: PendingSenders
  /** Where the sync keeps the last account signed in here (`sync-account`). */
  storage: () => Storage | null
  /** What follows a drain the server answered something in. */
  afterDrain: (account: string, answer: DrainAnswer) => Promise<void>
  setTimer: (run: () => void, ms: number) => unknown
  clearTimer: (timer: unknown) => void
}

/**
 * Decides when the changes made offline are sent: when a page loads with the queue's account signed in, when the
 * connection comes back and the last account here was the queue's, and again on the outbox's back-off after a failure.
 * Another account signed in forgets the queue, since this browser can no longer send as the account that made it.
 */
export function createPendingSender(deps: PendingSenderDeps) {
  let timer: unknown = null
  const cancel = () => {
    if (timer !== null) deps.clearTimer(timer)
    timer = null
  }

  const drain = async (account: string): Promise<void> => {
    cancel()
    const answer = await deps.queue.drain(account, deps.senders)
    if (answer.sent > 0 || answer.refused.length > 0) await deps.afterDrain(account, answer)
    if (answer.retryInMs !== null) {
      cancel()
      timer = deps.setTimer(() => {
        timer = null
        void drain(account)
      }, answer.retryInMs)
    }
  }

  return {
    /** A page loaded online, with `username` signed in, or no one. */
    signedIn: async (username: string | null): Promise<void> => {
      const owner = deps.queue.account()
      if (username === null || owner === null) return
      if (owner !== username) {
        deps.queue.forget()
        return
      }
      await drain(username)
    },
    /** The connection came back. */
    online: async (): Promise<void> => {
      const last = readItem(deps.storage(), ACCOUNT_KEY)
      if (last !== null && deps.queue.account() === last) await drain(last)
    },
    stop: cancel,
  }
}

/** Why a change made offline was refused, as the reader is told it. */
type Reason = 'gone' | 'quota-book' | 'quota-user' | 'page'

/** The kinds of change a refusal names: a new highlight or bookmark, or a change to one. */
type Noun = 'highlight' | 'highlight change' | 'bookmark' | 'bookmark change'

const NOUN: Record<PendingChange['kind'], Noun> = {
  'highlight-create': 'highlight',
  'highlight-update': 'highlight change',
  'highlight-delete': 'highlight change',
  'bookmark-create': 'bookmark',
  'bookmark-delete': 'bookmark change',
}

function reasonFor({ problem }: Refusal): Reason {
  if (problem === 'not_found') return 'gone'
  return problem === 'quota-book' || problem === 'quota-user' ? problem : 'page'
}

/**
 * The sentence for `count` changes of one kind refused for one reason. `max` is the limit a quota reason names,
 * written as the page's locale writes numbers. Each kind and reason is a whole sentence, so a translation can fit
 * its words to the count.
 */
function refusalSentence(noun: Noun, reason: Reason, count: number, max: string): MessageDescriptor {
  switch (`${noun}:${reason}`) {
    case 'highlight:gone':
      return msg`${plural(count, {
        one: '# highlight made offline couldn’t be saved: the book is no longer available.',
        other: '# highlights made offline couldn’t be saved: the book is no longer available.',
      })}`
    case 'highlight:quota-book':
      return msg`${plural(count, {
        one: `# highlight made offline couldn’t be saved: you’ve reached ${max} highlights in this book.`,
        other: `# highlights made offline couldn’t be saved: you’ve reached ${max} highlights in this book.`,
      })}`
    case 'highlight:quota-user':
      return msg`${plural(count, {
        one: `# highlight made offline couldn’t be saved: you’ve reached ${max} highlights.`,
        other: `# highlights made offline couldn’t be saved: you’ve reached ${max} highlights.`,
      })}`
    case 'highlight:page':
      return msg`${plural(count, {
        one: '# highlight made offline couldn’t be saved: the page has changed since it was downloaded.',
        other: '# highlights made offline couldn’t be saved: the page has changed since it was downloaded.',
      })}`
    case 'highlight change:gone':
      return msg`${plural(count, {
        one: '# highlight change made offline couldn’t be saved: the book is no longer available.',
        other: '# highlight changes made offline couldn’t be saved: the book is no longer available.',
      })}`
    case 'highlight change:quota-book':
      return msg`${plural(count, {
        one: `# highlight change made offline couldn’t be saved: you’ve reached ${max} highlights in this book.`,
        other: `# highlight changes made offline couldn’t be saved: you’ve reached ${max} highlights in this book.`,
      })}`
    case 'highlight change:quota-user':
      return msg`${plural(count, {
        one: `# highlight change made offline couldn’t be saved: you’ve reached ${max} highlights.`,
        other: `# highlight changes made offline couldn’t be saved: you’ve reached ${max} highlights.`,
      })}`
    case 'highlight change:page':
      return msg`${plural(count, {
        one: '# highlight change made offline couldn’t be saved: the page has changed since it was downloaded.',
        other: '# highlight changes made offline couldn’t be saved: the page has changed since it was downloaded.',
      })}`
    case 'bookmark:gone':
      return msg`${plural(count, {
        one: '# bookmark made offline couldn’t be saved: the book is no longer available.',
        other: '# bookmarks made offline couldn’t be saved: the book is no longer available.',
      })}`
    case 'bookmark:quota-book':
      return msg`${plural(count, {
        one: `# bookmark made offline couldn’t be saved: you’ve reached ${max} bookmarks in this book.`,
        other: `# bookmarks made offline couldn’t be saved: you’ve reached ${max} bookmarks in this book.`,
      })}`
    case 'bookmark:quota-user':
      return msg`${plural(count, {
        one: `# bookmark made offline couldn’t be saved: you’ve reached ${max} bookmarks.`,
        other: `# bookmarks made offline couldn’t be saved: you’ve reached ${max} bookmarks.`,
      })}`
    case 'bookmark:page':
      return msg`${plural(count, {
        one: '# bookmark made offline couldn’t be saved: the page is no longer in the book.',
        other: '# bookmarks made offline couldn’t be saved: the page is no longer in the book.',
      })}`
    case 'bookmark change:gone':
      return msg`${plural(count, {
        one: '# bookmark change made offline couldn’t be saved: the book is no longer available.',
        other: '# bookmark changes made offline couldn’t be saved: the book is no longer available.',
      })}`
    case 'bookmark change:quota-book':
      return msg`${plural(count, {
        one: `# bookmark change made offline couldn’t be saved: you’ve reached ${max} bookmarks in this book.`,
        other: `# bookmark changes made offline couldn’t be saved: you’ve reached ${max} bookmarks in this book.`,
      })}`
    case 'bookmark change:quota-user':
      return msg`${plural(count, {
        one: `# bookmark change made offline couldn’t be saved: you’ve reached ${max} bookmarks.`,
        other: `# bookmark changes made offline couldn’t be saved: you’ve reached ${max} bookmarks.`,
      })}`
    default:
      return msg`${plural(count, {
        one: '# bookmark change made offline couldn’t be saved: the page is no longer in the book.',
        other: '# bookmark changes made offline couldn’t be saved: the page is no longer in the book.',
      })}`
  }
}

/** The limit a quota reason names, for highlights or bookmarks. */
function limitOf(noun: Noun, reason: Reason): number {
  const bookmark = noun.startsWith('bookmark')
  if (reason === 'quota-book') return bookmark ? MAX_BOOKMARKS_PER_BOOK : MAX_HIGHLIGHTS_PER_BOOK
  return bookmark ? MAX_BOOKMARKS_PER_USER : MAX_HIGHLIGHTS_PER_USER
}

/**
 * Which changes made offline the server refused, and why, for one toast in `locale`: a sentence for each kind of
 * change and reason, such as "1 highlight made offline couldn’t be saved: the page has changed since it was
 * downloaded." None when nothing was refused.
 */
export function refusalText(refused: readonly Refusal[], locale = 'en'): MessageDescriptor[] {
  const counts = new Map<string, { noun: Noun; reason: Reason; count: number }>()
  for (const refusal of refused) {
    const noun = NOUN[refusal.change.kind]
    const reason = reasonFor(refusal)
    const key = `${noun}\n${reason}`
    const group = counts.get(key) ?? { noun, reason, count: 0 }
    group.count++
    counts.set(key, group)
  }
  const numbers = new Intl.NumberFormat(intlLocale(locale))
  return [...counts.values()].map(({ noun, reason, count }) =>
    refusalSentence(noun, reason, count, numbers.format(limitOf(noun, reason))),
  )
}

/**
 * What follows a drain: each answered book's kept lists are loaded again from the server, so a later offline visit
 * shows what was sent; then any open list loads again; then the reader is told what was refused.
 */
export function afterDrain({
  refresh,
  announce,
  toast,
}: {
  refresh: (book: string, account: string) => Promise<unknown>
  announce: () => void
  /** Tells the reader about the refused changes, never none. */
  toast: (refused: readonly Refusal[]) => void
}) {
  return async (account: string, answer: DrainAnswer): Promise<void> => {
    for (const book of answer.books) await refresh(book, account).catch(() => {})
    announce()
    if (answer.refused.length > 0) toast(answer.refused)
  }
}

/**
 * This browser's sender: the queue in `localStorage`, the reader's own clients, the page's timers, and the snapshots
 * of downloaded books, loaded again from the server after a drain. `say` tells the reader about refused changes.
 */
export function browserPendingSender(say: (refused: readonly Refusal[]) => void) {
  return createPendingSender({
    queue: pendingChanges,
    senders: clientSenders,
    storage: browserStorage,
    afterDrain: afterDrain({
      refresh: (book, account) => refreshMarksIfDownloaded(book, account, serverMarks),
      announce: announcePendingSent,
      toast: say,
    }),
    setTimer: (run, ms) => globalThis.setTimeout(run, ms),
    clearTimer: (timer) => globalThis.clearTimeout(timer as ReturnType<typeof setTimeout>),
  })
}
