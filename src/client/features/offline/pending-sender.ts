import { PROBLEM_TEXT as BOOKMARK_TEXT } from '~/client/features/bookmarks/bookmark-list'
import { PROBLEM_TEXT as HIGHLIGHT_TEXT } from '~/client/features/highlights/highlight-list'
import { ACCOUNT_KEY } from '~/client/features/sync/local'
import { browserStorage, readItem } from '~/client/lib/storage-keys'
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

const PAGE_CHANGED = 'the page has changed since it was downloaded'

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

/** Why a change made offline was refused, as the end of a sentence. */
function reasonFor({ change, problem }: Refusal): string {
  const bookmark = change.kind.startsWith('bookmark')
  if (problem === 'not_found') return 'the book is no longer available'
  if (problem === 'quota-book' || problem === 'quota-user') {
    return lowerFirst(bookmark ? BOOKMARK_TEXT[problem] : HIGHLIGHT_TEXT[problem])
  }
  return bookmark ? 'the page is no longer in the book' : PAGE_CHANGED
}

const NOUN: Record<PendingChange['kind'], string> = {
  'highlight-create': 'highlight',
  'highlight-update': 'highlight change',
  'highlight-delete': 'highlight change',
  'bookmark-create': 'bookmark',
  'bookmark-delete': 'bookmark change',
}

/**
 * The one toast saying which changes made offline the server refused, and why: a sentence for each kind of change and
 * reason, such as "1 highlight made offline couldn’t be saved: the page has changed since it was downloaded."
 */
export function refusalText(refused: readonly Refusal[]): string | null {
  const counts = new Map<string, { noun: string; reason: string; count: number }>()
  for (const refusal of refused) {
    const noun = NOUN[refusal.change.kind]
    const reason = reasonFor(refusal)
    const key = `${noun}\n${reason}`
    const group = counts.get(key) ?? { noun, reason, count: 0 }
    group.count++
    counts.set(key, group)
  }
  if (counts.size === 0) return null
  return [...counts.values()]
    .map(({ noun, reason, count }) => {
      const sentence = `${count} ${count === 1 ? noun : `${noun}s`} made offline couldn’t be saved: ${reason}`
      return sentence.endsWith('.') ? sentence : `${sentence}.`
    })
    .join(' ')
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
  toast: (text: string) => void
}) {
  return async (account: string, answer: DrainAnswer): Promise<void> => {
    for (const book of answer.books) await refresh(book, account).catch(() => {})
    announce()
    const text = refusalText(answer.refused)
    if (text) toast(text)
  }
}

/**
 * This browser's sender: the queue in `localStorage`, the reader's own clients, the page's timers, and the snapshots
 * of downloaded books, loaded again from the server after a drain. `say` shows a toast.
 */
export function browserPendingSender(say: (text: string) => void) {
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
