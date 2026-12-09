import type { QueueAt, QueueChange, QueueItem, QueueState } from '~/shared/listen-queue/contract'
import { MAX_QUEUE } from '~/shared/listen-queue/limits'
import type { QueueProblem, QueueResult } from './queue-client'

export interface QueueDeps {
  load: () => Promise<QueueState>
  change: (change: QueueChange) => Promise<QueueResult>
  toast: (text: string) => void
}

export type QueueStoreState = 'loading' | 'ready' | 'signed_out' | 'unavailable'

export interface QueueSnapshot {
  state: QueueStoreState
  items: QueueItem[]
}

export const QUEUE_PROBLEM_TEXT: Record<QueueProblem, string> = {
  full: `Your queue is full (${MAX_QUEUE})`,
  signed_out: 'You’ve been signed out. Sign in to keep a queue.',
  not_found: 'That can’t be queued: it may have been removed, or be an audiobook.',
  invalid: 'Couldn’t change your queue. Try again.',
  failed: 'Couldn’t change your queue. Try again.',
  offline: 'You’re offline. Try again when you’re back online.',
}

const booksText = (n: number) => `${n} ${n === 1 ? 'book' : 'books'}`

/**
 * The reader's listening queue for the whole tab: one store that every Add to queue button, Up next and the player
 * share. It holds what the server last answered, and applies each answer as it comes. Changes go one at a time, in
 * order, so a slow answer can't land after a later one. Removing and reordering show at once and are put back if the
 * server refuses.
 */
export class ListenQueueStore {
  private snapshot: QueueSnapshot = { state: 'loading', items: [] }
  private readonly listeners = new Set<() => void>()
  /** Whether the store is started for a signed-in reader; null before the first start. */
  private signedIn: boolean | null = null
  private loading: Promise<void> | null = null
  /** The read on its way, if any. */
  private reading: Promise<void> | null = null
  /** Counts sign-ins and sign-outs, so a read begun before one is dropped. */
  private session = 0
  private turn: Promise<unknown> = Promise.resolve()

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

  /** Follows who is signed in: loads the queue once for a signed-in reader, and forgets it on sign-out. */
  start(signedIn: boolean): Promise<void> {
    if (signedIn === this.signedIn) return this.loading ?? Promise.resolve()
    this.signedIn = signedIn
    this.session++
    if (!signedIn) {
      this.loading = null
      this.reading = null
      this.set({ state: 'signed_out', items: [] })
      return Promise.resolve()
    }
    this.set({ state: 'loading', items: [] })
    return this.load()
  }

  /** Reads the queue again, sharing a read already on its way; a read that fails keeps what the store holds. */
  load(): Promise<void> {
    if (this.reading) return this.reading
    const session = this.session
    const loading = (async () => {
      let answer: QueueState
      try {
        answer = await this.deps.load()
      } catch {
        if (session === this.session && this.snapshot.state === 'loading') this.set({ state: 'unavailable' })
        return
      }
      if (session !== this.session) return
      if (answer.state === 'ready') this.set({ state: 'ready', items: answer.items })
      else if (this.snapshot.state === 'loading' || answer.state === 'signed_out')
        this.set({ state: answer.state, items: [] })
    })().finally(() => {
      if (this.reading === loading) this.reading = null
    })
    this.loading = loading
    this.reading = loading
    return loading
  }

  /**
   * Sends one change after any still on its way. `shown` is what the queue shows meanwhile, put back if the server
   * refuses; `quiet` leaves a refusal unsaid. Answers the server's queue, or null when it refused.
   */
  private send(change: QueueChange, shown?: QueueItem[], quiet = false): Promise<QueueItem[] | null> {
    if (this.snapshot.state !== 'ready') return Promise.resolve(null)
    const before = this.snapshot.items
    if (shown) this.set({ items: shown })
    const sent = this.turn.then(async () => {
      const result = await this.deps.change(change)
      if (result.ok) {
        this.set({ items: result.value })
        return result.value
      }
      if (shown) this.set({ items: before })
      if (!quiet) this.deps.toast(QUEUE_PROBLEM_TEXT[result.problem])
      return null
    })
    this.turn = sent
    return sent
  }

  async add(book: string, at: QueueAt = 'end'): Promise<boolean> {
    return (await this.send({ intent: 'add', books: [book], at })) !== null
  }

  /** Queues a manual shelf's books and says how many it added. */
  async addShelf(shelf: string, at: QueueAt = 'end'): Promise<boolean> {
    const before = new Set(this.snapshot.items.map((item) => item.book))
    const items = await this.send({ intent: 'add-shelf', shelf, at })
    if (items === null) return false
    const added = items.filter((item) => !before.has(item.book)).length
    this.deps.toast(
      added === 0 ? 'Everything on this shelf is already in your queue' : `Added ${booksText(added)} to your queue`,
    )
    return true
  }

  /** Takes a book off the queue; `quiet` leaves a refusal unsaid, for removals the reader didn't ask for. */
  async remove(book: string, { quiet = false }: { quiet?: boolean } = {}): Promise<boolean> {
    const shown = this.snapshot.items.filter((item) => item.book !== book)
    return (await this.send({ intent: 'remove', book }, shown, quiet)) !== null
  }

  /** Puts the queue in this order: the books named first, the rest after them in their places. */
  async order(books: string[]): Promise<boolean> {
    if (books.length === 0) return true
    const { items } = this.snapshot
    const shown = [
      ...books.flatMap((book) => items.filter((item) => item.book === book)),
      ...items.filter((item) => !books.includes(item.book)),
    ]
    return (await this.send({ intent: 'order', books }, shown)) !== null
  }

  async clear(): Promise<boolean> {
    return (await this.send({ intent: 'clear' }, [])) !== null
  }

  /**
   * The first book queued, taken off the queue, for read aloud to play next; null when nothing is queued. When its
   * removal can't be sent, it still answers the book, and the book stays queued for the reader to remove.
   */
  async takeNext(): Promise<QueueItem | null> {
    if (this.loading) await this.loading
    const first = this.snapshot.items[0]
    if (!first || this.snapshot.state !== 'ready') return null
    await this.send({ intent: 'remove', book: first.book }, this.snapshot.items.slice(1), true)
    return first
  }
}
