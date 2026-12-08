import type { NoteProblem } from './notes-client'

/** How a save went: through, or refused with the problem that stopped it. */
export type SaveResult = { ok: true } | { ok: false; problem: NoteProblem }

/**
 * What the indicator shows: `idle` before any change, `saving` from a change until its save is through, `saved`,
 * `retrying` after a save failed, `conflict` once a newer revision was found, and `stopped` after a refusal a retry
 * can't fix (`problem` says which).
 */
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'retrying' | 'conflict' | 'stopped'

/** How long after the last change a save starts. */
export const SAVE_DELAY_MS = 1000

const FIRST_RETRY_MS = 2000
const LONGEST_RETRY_MS = 30_000

/** Problems that may go away by themselves, so the save is tried again. */
const PASSING: readonly NoteProblem[] = ['offline', 'failed', 'limited']

/**
 * Saves a note in the background: a second after the last change, with one save in flight at a time. A change made
 * during a save is saved after it. A failed save is retried after 2, 4, 8… seconds, at most 30; a conflict stops
 * saving for good, as does a refusal a retry can't fix.
 */
export class Autosave {
  private timer: ReturnType<typeof setTimeout> | undefined
  private dirty = false
  private inFlight = false
  private failures = 0
  private ended = false
  /** Closed: no more changes are taken, and what is left unsaved is sent once, without retries. */
  private closing = false
  problem: NoteProblem | null = null
  /** Callers of whenSaved, told once nothing is unsaved or saving has ended. */
  private waiters: ((saved: boolean) => void)[] = []

  constructor(private readonly options: { save: () => Promise<SaveResult>; onStatus: (status: SaveStatus) => void }) {}

  /** Whether a change hasn't been saved yet, counting one whose save is in flight. */
  get unsaved(): boolean {
    return this.dirty || this.inFlight
  }

  /** Marks the page changed: it saves a second after the last change. */
  changed(): void {
    if (this.ended || this.closing) return
    this.dirty = true
    this.options.onStatus('saving')
    if (!this.inFlight && this.failures === 0) this.wait(SAVE_DELAY_MS)
  }

  /** Saves a waiting change now, as when the page is hidden. */
  flush(): void {
    if (this.ended || !this.dirty || this.inFlight) return
    clearTimeout(this.timer)
    void this.run()
  }

  /**
   * Ends, sending what is left unsaved once: at once, or as soon as a save in flight is through, so a change made
   * while it was under way isn't lost. Nothing is retried after, and no change is taken.
   */
  close(): void {
    if (this.ended || this.closing) return
    this.closing = true
    clearTimeout(this.timer)
    if (this.dirty && !this.inFlight) void this.run()
    else if (!this.inFlight) this.ended = true
  }

  dispose(): void {
    this.ended = true
    clearTimeout(this.timer)
    this.tellWaiters()
  }

  /**
   * Saves a waiting change now and answers true once nothing is unsaved, or false when saving stops, meets a conflict
   * or ends with a change unsaved. A failed save that is retried is waited through.
   */
  whenSaved(): Promise<boolean> {
    if (this.ended) return Promise.resolve(!this.unsaved && this.problem === null)
    if (!this.unsaved) return Promise.resolve(true)
    const saved = new Promise<boolean>((resolve) => this.waiters.push(resolve))
    this.flush()
    return saved
  }

  /** Answers the waiting callers once saving has settled one way or the other. */
  private tellWaiters(): void {
    if (this.waiters.length === 0) return
    const saved = !this.unsaved && this.problem === null
    if (!this.ended && !saved) return
    const waiters = this.waiters
    this.waiters = []
    for (const resolve of waiters) resolve(saved)
  }

  private wait(ms: number): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.run(), ms)
  }

  private stop(status: SaveStatus, problem: NoteProblem): void {
    this.ended = true
    this.problem = problem
    clearTimeout(this.timer)
    this.options.onStatus(status)
    this.tellWaiters()
  }

  private async run(): Promise<void> {
    if (this.ended || !this.dirty || this.inFlight) return
    this.dirty = false
    this.inFlight = true
    this.options.onStatus('saving')
    let result: SaveResult
    try {
      result = await this.options.save()
    } catch {
      result = { ok: false, problem: 'failed' }
    }
    this.inFlight = false
    if (this.ended) return
    if (this.closing) {
      if (result.ok && this.dirty) void this.run()
      else this.ended = true
      this.tellWaiters()
      return
    }
    if (result.ok) {
      this.failures = 0
      if (this.dirty) this.wait(this.waiters.length ? 0 : SAVE_DELAY_MS)
      else this.options.onStatus('saved')
      this.tellWaiters()
      return
    }
    if (result.problem === 'conflict') return this.stop('conflict', 'conflict')
    if (!PASSING.includes(result.problem)) return this.stop('stopped', result.problem)
    this.dirty = true
    this.failures++
    this.options.onStatus('retrying')
    this.wait(Math.min(LONGEST_RETRY_MS, FIRST_RETRY_MS * 2 ** (this.failures - 1)))
  }
}
