import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import type { QueueAt, QueueChange, QueueItem, QueueState } from '~/shared/listen-queue/contract'
import { MAX_QUEUE } from '~/shared/listen-queue/limits'
import type { QueueProblem, QueueResult } from './queue-client'

export interface QueueDeps {
  load: () => Promise<QueueState>
  change: (change: QueueChange) => Promise<QueueResult>
  /** Says something to the reader, in the page's language. */
  toast: (message: MessageDescriptor) => void
}

export type QueueStoreState = 'loading' | 'ready' | 'signed_out' | 'unavailable'

export interface QueueSnapshot {
  state: QueueStoreState
  items: QueueItem[]
}

const max = MAX_QUEUE

export const QUEUE_PROBLEMS: Record<QueueProblem, MessageDescriptor> = {
  full: msg`Your queue is full (${max})`,
  signed_out: msg`You’ve been signed out. Sign in to keep a queue.`,
  not_found: msg`That can’t be queued: it may have been removed, or be an audiobook.`,
  invalid: msg`Couldn’t change your queue. Try again.`,
  failed: msg`Couldn’t change your queue. Try again.`,
  offline: msg`You’re offline. Try again when you’re back online.`,
}

/** A change on its way to the server, and how it changes the queue shown until the server answers. */
interface Pending {
  shown: (items: QueueItem[]) => QueueItem[]
}

const keep = (items: QueueItem[]) => items

/**
 * The reader's listening queue for the whole tab: one store that every Add to queue button, Up next and the player
 * share. It holds the queue the server last answered, and shows it with each change still on its way applied on top,
 * so removing and reordering show at once, a refused change drops out alone, and an earlier answer can't undo a later
 * change. Changes go to the server one at a time, in order.
 */
export class ListenQueueStore {
  private snapshot: QueueSnapshot = { state: 'loading', items: [] }
  private readonly listeners = new Set<() => void>()
  /** Whether the store is started for a signed-in reader; null before the first start. */
  private signedIn: boolean | null = null
  private loading: Promise<void> | null = null
  /** The read on its way, if any. */
  private reading: Promise<void> | null = null
  /** Counts sign-ins and sign-outs, so a read or change begun before one is dropped. */
  private session = 0
  private turn: Promise<unknown> = Promise.resolve()
  /** The queue as the server last answered it. */
  private confirmed: QueueItem[] = []
  private pending: Pending[] = []
  /** Counts the changes sent, so a read begun before one doesn't undo it. */
  private sentCount = 0
  /** Books `takeNext` has handed out, never handed out again, even if their removal failed. */
  private readonly taken = new Set<string>()

  constructor(private readonly deps: QueueDeps) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): QueueSnapshot => this.snapshot

  has(book: string): boolean {
    return this.snapshot.items.some((item) => item.book === book)
  }

  private set(next: Partial<QueueSnapshot>) {
    this.snapshot = { ...this.snapshot, ...next }
    for (const listener of this.listeners) listener()
  }

  /** Shows the server's queue with every change still on its way applied, in the order sent. */
  private show() {
    this.set({ items: this.pending.reduce((items, change) => change.shown(items), this.confirmed) })
  }

  /** Follows who is signed in: loads the queue once for a signed-in reader, and forgets it on sign-out. */
  start(signedIn: boolean): Promise<void> {
    if (signedIn === this.signedIn) return this.loading ?? Promise.resolve()
    this.signedIn = signedIn
    this.session++
    this.confirmed = []
    this.pending = []
    this.taken.clear()
    if (!signedIn) {
      this.loading = null
      this.reading = null
      this.set({ state: 'signed_out', items: [] })
      return Promise.resolve()
    }
    this.set({ state: 'loading', items: [] })
    return this.load()
  }

  /**
   * Reads the queue again, sharing a read already on its way. A read that fails keeps what the store holds, and so does
   * one that answers after a change was sent, as it may not hold that change.
   */
  load(): Promise<void> {
    if (this.reading) return this.reading
    const session = this.session
    const sentBefore = this.sentCount
    const loading = (async () => {
      let answer: QueueState
      try {
        answer = await this.deps.load()
      } catch {
        if (session === this.session && this.snapshot.state === 'loading') this.set({ state: 'unavailable' })
        return
      }
      if (session !== this.session || this.sentCount !== sentBefore) return
      if (answer.state === 'ready') {
        this.confirmed = answer.items
        this.set({ state: 'ready' })
        this.show()
      } else if (this.snapshot.state === 'loading' || answer.state === 'signed_out') {
        this.confirmed = []
        this.set({ state: answer.state, items: [] })
      }
    })().finally(() => {
      if (this.reading === loading) this.reading = null
    })
    this.loading = loading
    this.reading = loading
    return loading
  }

  /**
   * Sends one change after any still on its way. `shown` is how it changes the queue shown until the server answers;
   * `quiet` leaves a refusal unsaid. Answers the server's queue, or null when it refused.
   */
  private send(change: QueueChange, shown = keep, quiet = false): Promise<QueueItem[] | null> {
    if (this.snapshot.state !== 'ready') return Promise.resolve(null)
    const session = this.session
    const entry: Pending = { shown }
    this.pending.push(entry)
    this.sentCount++
    this.show()
    const sent = this.turn.then(async (): Promise<QueueItem[] | null> => {
      let result: QueueResult
      try {
        result = await this.deps.change(change)
      } catch {
        result = { ok: false, problem: 'failed' }
      }
      if (session !== this.session) return null
      this.pending = this.pending.filter((p) => p !== entry)
      if (result.ok) this.confirmed = result.value
      this.show()
      if (result.ok) return result.value
      if (!quiet) this.deps.toast(QUEUE_PROBLEMS[result.problem])
      return null
    })
    this.turn = sent.catch(() => null)
    return sent
  }

  async add(book: string, at: QueueAt = 'end'): Promise<boolean> {
    this.taken.delete(book)
    return (await this.send({ intent: 'add', books: [book], at })) !== null
  }

  /** Queues a manual shelf's books and says how many it added. */
  async addShelf(shelf: string, at: QueueAt = 'end'): Promise<boolean> {
    const before = new Set(this.snapshot.items.map((item) => item.book))
    const items = await this.send({ intent: 'add-shelf', shelf, at })
    if (items === null) return false
    const added = items.filter((item) => !before.has(item.book)).length
    this.deps.toast(
      added === 0
        ? msg`Everything on this shelf is already in your queue`
        : msg`Added ${plural(added, { one: '# book', other: '# books' })} to your queue`,
    )
    return true
  }

  /** Takes a book off the queue; `quiet` leaves a refusal unsaid, for removals the reader didn't ask for. */
  async remove(book: string, { quiet = false }: { quiet?: boolean } = {}): Promise<boolean> {
    const shown = (items: QueueItem[]) => items.filter((item) => item.book !== book)
    return (await this.send({ intent: 'remove', book }, shown, quiet)) !== null
  }

  /** Puts the queue in this order: the books named first, the rest after them in their places. */
  async order(books: string[]): Promise<boolean> {
    if (books.length === 0) return true
    const shown = (items: QueueItem[]) => [
      ...books.flatMap((book) => items.filter((item) => item.book === book)),
      ...items.filter((item) => !books.includes(item.book)),
    ]
    return (await this.send({ intent: 'order', books }, shown)) !== null
  }

  async clear(): Promise<boolean> {
    return (await this.send({ intent: 'clear' }, () => [])) !== null
  }

  /**
   * The first book queued, for read aloud to play next, or null when nothing is: picked from what the store holds, so
   * it answers without the network, and taken off the queue in the background. It passes over `ended`, the book that
   * just ended, and any book it handed out before. If the removal can't be sent, the book stays queued for the reader
   * to remove, and isn't handed out again.
   */
  async takeNext(ended?: string): Promise<QueueItem | null> {
    if (this.loading) await this.loading
    if (this.snapshot.state !== 'ready') return null
    const next = this.snapshot.items.find((item) => item.book !== ended && !this.taken.has(item.book))
    if (!next) return null
    this.taken.add(next.book)
    void this.remove(next.book, { quiet: true })
    return next
  }
}
