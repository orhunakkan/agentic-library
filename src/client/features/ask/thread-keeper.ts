import { fitThread, type Thread } from '~/shared/ask/thread'
import type { AskThreadsErrorCode } from '~/shared/ask/thread-contract'
import {
  clearThread,
  clearUnsaved,
  clearUnsavedThreads,
  loadThread,
  saveThread,
  saveUnsaved,
  unsavedThreads,
} from './thread-store'
import type { ThreadsApi } from './threads-client'

/** Where a book's open conversation is kept: in this browser (the default), or in the reader's account. */
export type KeptIn = 'browser' | 'account'

export interface KeeperView {
  thread: Thread
  /** The open conversation's id in the account; null while it is kept in this browser. */
  id: string | null
  keptIn: KeptIn
  /** Whether the open conversation has changes the account hasn't got yet. */
  unsaved: boolean
}

export interface KeeperDeps {
  storage: Storage | null
  api: ThreadsApi
  newId?: () => string
}

/** How long after the last change a conversation kept in the account is saved. */
export const SAVE_DELAY_MS = 500

/** Refusals a copy left unsaved will always get, so it is dropped rather than sent again. */
const NEVER_TAKEN: readonly AskThreadsErrorCode[] = ['taken', 'invalid', 'not_found']

/** The conversation's switches with no turns: what Clear and New keep. */
const switchesOf = (thread: Thread): Thread => ({ ...thread, turns: [] })

/**
 * One book's open Ask conversation and where it is kept. In this browser it reads and writes `ask:<slug>` as Ask
 * always has. In the account it saves the whole thread a moment after each change, retries a failed save on the next
 * change or flush, and can start a new conversation, open or delete a past one, and list them.
 */
export class ThreadKeeper {
  readonly #book: string
  readonly #storage: Storage | null
  readonly #api: ThreadsApi
  readonly #newId: () => string
  readonly #onChange: (view: KeeperView) => void
  #view: KeeperView
  #timer: ReturnType<typeof setTimeout> | null = null
  /** The save on its way, which a flush waits for rather than sending a second at once. */
  #saving: Promise<boolean> | null = null
  /** Whether the open conversation came from this browser, whose copy is removed once the account has it. */
  #fromBrowser = false
  #closed = false
  /** Another keeper has the conversation now, so this one writes nothing more. */
  #handedOver = false
  /** Gives up the saves on their way, when another keeper can't wait for them. */
  readonly #givingUp = new AbortController()
  /** The move into the account on its way, whose copies would land late on what another keeper has gone on with. */
  #movingIn: Promise<void> = Promise.resolve()

  constructor(book: string, deps: KeeperDeps, onChange: (view: KeeperView) => void) {
    this.#book = book
    this.#storage = deps.storage
    this.#api = deps.api
    this.#newId = deps.newId ?? (() => crypto.randomUUID())
    this.#onChange = onChange
    this.#view = { thread: loadThread(this.#storage, book), id: null, keptIn: 'browser', unsaved: false }
  }

  get view(): KeeperView {
    return this.#view
  }

  #set(change: Partial<KeeperView>): void {
    this.#view = { ...this.#view, ...change }
    if (!this.#closed) this.#onChange(this.#view)
  }

  /** Any change to the open conversation: an answer, a stopped answer, a quiz pick or a switch. */
  store(next: Thread): void {
    if (this.#handedOver) return
    if (this.#view.keptIn === 'browser') {
      saveThread(this.#storage, this.#book, next)
      this.#set({ thread: next })
      return
    }
    const unsaved = this.#view.unsaved || next.turns.length > 0
    this.#set({ thread: next, unsaved })
    if (unsaved && this.#view.id) saveUnsaved(this.#storage, this.#book, this.#view.id, next)
    this.#schedule()
  }

  #cancelTimer(): void {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
  }

  #schedule(): void {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = this.#view.unsaved ? setTimeout(() => void this.flush(), SAVE_DELAY_MS) : null
  }

  /** Sends the open conversation now if the account hasn't got it; answers whether nothing is left unsaved. */
  async flush(): Promise<boolean> {
    this.#cancelTimer()
    /** Inline, with no await while nothing is on its way, so two flushes at once can't both get past it. */
    while (this.#saving) await this.#saving
    const { keptIn, id, thread, unsaved } = this.#view
    if (this.#handedOver) return true
    if (keptIn !== 'account' || id === null || !unsaved) return true
    this.#saving = this.#api.save(this.#book, id, fitThread(thread), this.#givingUp.signal).then((result) => result.ok)
    const saved = await this.#saving
    this.#saving = null
    if (saved && this.#fromBrowser) {
      clearThread(this.#storage, this.#book)
      this.#fromBrowser = false
    }
    /** The copy goes once the account has the conversation as it is now; a later change keeps it. */
    if (saved && (this.#view.id !== id || this.#view.thread === thread)) clearUnsaved(this.#storage, this.#book, id)
    if (this.#view.id !== id) return saved
    if (saved && this.#view.thread === thread) this.#set({ unsaved: false })
    else if (saved) this.#schedule()
    return saved && !this.#view.unsaved
  }

  /**
   * Moves the conversation into the account, once keeping is on. This browser's thread, when it has turns, is saved
   * there as a new conversation and its local copy removed once that succeeds. Otherwise the newest kept conversation
   * opens, unless the reader has started asking in the meantime, or the one called `preferred`, when there is one.
   */
  keepInAccount(preferred: string | null = null): Promise<void> {
    this.#movingIn = this.#moveIn(preferred)
    return this.#movingIn
  }

  async #moveIn(preferred: string | null): Promise<void> {
    if (this.#handedOver) return
    const current = this.#view.thread
    const id = this.#newId()
    if (current.turns.length > 0) {
      this.#fromBrowser = true
      this.#set({ keptIn: 'account', id, unsaved: true })
      await this.flush()
      return
    }
    this.#set({ keptIn: 'account', id, thread: switchesOf(current), unsaved: false })
    await this.#sendLeftovers()
    const listed = await this.#api.list(this.#book)
    const threads = listed.ok ? listed.value.threads : []
    const wanted = threads.find((thread) => thread.id === preferred) ?? threads[0]
    if (!wanted || !this.#untouched(id)) return
    const opened = await this.#api.open(this.#book, wanted.id)
    if (opened.ok && this.#untouched(id))
      this.#set({ id: opened.value.id, thread: opened.value.thread, unsaved: false })
  }

  /**
   * Sends the book's copies left unsaved, by a failed save or a closed tab, each under its own id, so they are the
   * newest when the list is read. A copy the account will never take is dropped; any other failure keeps it.
   */
  async #sendLeftovers(): Promise<void> {
    for (const { id, thread } of unsavedThreads(this.#storage, this.#book)) {
      if (id === this.#view.id) continue
      if (this.#givingUp.signal.aborted) return
      const result = await this.#api.save(this.#book, id, fitThread(thread), this.#givingUp.signal)
      if (result.ok || NEVER_TAKEN.includes(result.problem)) clearUnsaved(this.#storage, this.#book, id)
    }
  }

  /** Whether the open conversation is still the empty one `id`: nothing asked, nothing else opened. */
  #untouched(id: string): boolean {
    return this.#view.id === id && this.#view.thread.turns.length === 0
  }

  /** Back to this browser, starting from the open conversation so what is on screen isn't lost. */
  keepInBrowser(): void {
    this.#cancelTimer()
    this.#fromBrowser = false
    saveThread(this.#storage, this.#book, this.#view.thread)
    this.#set({ keptIn: 'browser', id: null, unsaved: false })
  }

  /**
   * Turns keeping on or off for the account. Off saves what is unsaved first, unless what was kept is being deleted,
   * and goes back to this browser; on brings the conversation in. Answers false, changing nothing, when it can't.
   */
  async setKeep(keep: boolean, deleteKept = false): Promise<boolean> {
    if (!keep && !deleteKept) await this.flush()
    if (deleteKept) {
      /** Nothing more is sent: what is on its way lands first, and then the delete takes it. */
      this.#cancelTimer()
      while (this.#saving) await this.#saving
    }
    const result = await this.#api.setKeep(keep, deleteKept)
    if (!result.ok) return false
    if (deleteKept) clearUnsavedThreads(this.#storage)
    if (keep) void this.keepInAccount()
    else this.keepInBrowser()
    return true
  }

  /**
   * In this browser: empties the conversation, keeping the switches, as Clear always has. In the account it starts a
   * new one instead, so the kept conversation is never overwritten.
   */
  clear(): void {
    if (this.#view.keptIn === 'account') {
      void this.startNew()
      return
    }
    const cleared = switchesOf(this.#view.thread)
    if (cleared.wholeBook || cleared.tutor) this.store(cleared)
    else {
      clearThread(this.#storage, this.#book)
      this.#set({ thread: cleared })
    }
  }

  /** In the account: leaves the open conversation as it is, saved, and starts an empty one, keeping the switches. */
  async startNew(): Promise<void> {
    const switches = switchesOf(this.#view.thread)
    await this.flush()
    this.#set({ id: this.#newId(), thread: switches, unsaved: false })
  }

  /** Opens a past conversation after saving the open one; false when it can't be opened. */
  async open(id: string): Promise<boolean> {
    await this.flush()
    const opened = await this.#api.open(this.#book, id)
    if (opened.ok) this.#set({ id: opened.value.id, thread: opened.value.thread, unsaved: false })
    return opened.ok
  }

  /** Deletes a kept conversation; deleting the open one starts a new one. */
  async remove(id: string): Promise<boolean> {
    /** A save of this conversation still on its way would bring it back after the delete, so it lands first. */
    if (id === this.#view.id) this.#cancelTimer()
    while (this.#saving) await this.#saving
    if (id === this.#view.id) this.#cancelTimer()
    const removed = await this.#api.remove(this.#book, id)
    if (!removed.ok) return false
    clearUnsaved(this.#storage, this.#book, id)
    if (id === this.#view.id) {
      this.#cancelTimer()
      this.#set({ id: this.#newId(), thread: switchesOf(this.#view.thread), unsaved: false })
    }
    return true
  }

  /** The book's kept conversations, after saving the open one so it is listed as it is now. */
  async list() {
    await this.flush()
    return this.#api.list(this.#book)
  }

  /**
   * Lets another keeper of this book go on with the conversation: what is unsaved is sent, or stays as the copy the
   * other one sends, and nothing is written from here again.
   */
  async handOver(): Promise<void> {
    await this.#movingIn
    await this.flush()
    this.#cancelTimer()
    this.#handedOver = true
  }

  /**
   * Stops a save that has kept another keeper waiting too long, which would otherwise land on top of what that one goes
   * on with. What it was sending stays as a copy in this browser, and nothing is written from here again.
   */
  giveUp(): void {
    this.#cancelTimer()
    this.#handedOver = true
    this.#givingUp.abort()
  }

  /** The book is no longer open: changes stop reaching the hook, and what is unsaved is still sent. */
  close(): Promise<boolean> {
    this.#closed = true
    return this.flush()
  }
}
