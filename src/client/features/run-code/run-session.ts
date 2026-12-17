import { engineBase } from '~/shared/run-code/engines'
import type { RunLang } from '~/shared/run-code/langs'
import type { ChapterListing } from '~/shared/run-code/listings'
import { PYTHON_IMPORTS } from '~/shared/run-code/python-packages'
import type { RunStatus } from './run-messages'
import type { Output } from './sandbox/output'
import type { RunError, RunRequest } from './sandbox/protocol'
import type { RunFrame } from './use-run-session'

/**
 * The rules of a run session: the languages whose examples share state while a book or repository is open, which
 * endings keep that state, how long it lasts without a run, and what “Run all above, then this” runs.
 * `use-run-session.ts` makes the frames they apply to.
 */

/** The languages that keep state between runs: Python's variables and SQLite's tables. */
export type SessionLang = 'python' | 'sql'

/** Where the examples sharing a session are, for the texts that say so. */
export type SessionPlace = 'book' | 'repository'

export const isSessionLang = (lang: RunLang): lang is SessionLang => lang === 'python' || lang === 'sql'

/**
 * Whether a run that ended with `status` leaves the session's frame, and so its state, in place. A run that ends by
 * itself keeps it, and so does a failed package load, as Python is still sound. A run cut off mid-way (a package
 * download out of time among them), or an engine or frame that failed, ends it, since the worker can't be trusted to
 * be idle.
 */
export const keepsFrame = (status: RunStatus): boolean =>
  status === 'done' || status === 'error' || status === 'packages_failed'

/** A frame unused this long is removed: it holds Pyodide's memory, so it mustn't outlive the reading. */
export const SESSION_IDLE_LIMIT = 30 * 60 * 1000

/**
 * The frames whose state a book's (or a repository's) Python and SQL examples share: one per language, kept between
 * runs and when the dialog closes, so a variable or a table one example makes is there for the next.
 */
export interface RunSession {
  /** The book or repository whose examples share it. */
  scope: string
  place: SessionPlace
  /** The language's frame, made if there is none or it left. Asking for it restarts its idle clock. */
  frame(lang: SessionLang): RunFrame
  /** Whether `frame` is still the language's frame. */
  owns(lang: SessionLang, frame: RunFrame): boolean
  /** Removes the language's frame, and with it every variable or table its examples made. */
  end(lang: SessionLang): void
  /** Notes the code an example ran without an error, in the state the language's frame holds now. */
  noteRun(lang: SessionLang, key: string, code: string): void
  /** Whether an example ran as `code`, without an error, and what it made is still there. */
  hasRun(lang: SessionLang, key: string, code: string): boolean
}

interface Held {
  frame: RunFrame
  idle: ReturnType<typeof setTimeout>
  /** The code each example last ran without an error in this frame, by its key. It goes when the frame does. */
  ran: Map<string, string>
}

/** A session with no frames yet. Frames are made only when a run asks, so one made in a render React drops holds none. */
export function makeSession(
  scope: string,
  place: SessionPlace,
  createFrame: () => RunFrame,
): { session: RunSession; endAll: () => void } {
  const held = new Map<SessionLang, Held>()
  const end = (lang: SessionLang) => {
    const current = held.get(lang)
    if (!current) return
    clearTimeout(current.idle)
    current.frame.el.remove()
    held.delete(lang)
  }
  const session: RunSession = {
    scope,
    place,
    frame(lang) {
      if (held.get(lang)?.frame.left) end(lang)
      const current = held.get(lang)
      if (current) clearTimeout(current.idle)
      const frame = current?.frame ?? createFrame()
      const ran = current?.ran ?? new Map<string, string>()
      held.set(lang, { frame, idle: setTimeout(() => end(lang), SESSION_IDLE_LIMIT), ran })
      return frame
    },
    owns: (lang, frame) => held.get(lang)?.frame === frame,
    end,
    noteRun: (lang, key, code) => {
      held.get(lang)?.ran.set(key, code)
    },
    hasRun: (lang, key, code) => {
      const current = held.get(lang)
      return current !== undefined && !current.frame.left && current.ran.get(key) === code
    },
  }
  return { session, endAll: () => [...held.keys()].forEach(end) }
}

/** Where an example is: its page in the chapter, or null in a file, and its number there. */
export type ExamplePlace = Pick<ChapterListing, 'page' | 'number'>

/** An example above that ended with an error, and that error's first line. */
export interface AboveError extends ExamplePlace {
  message: string
}

/** How far “Run all above, then this” has got, or what it did before the example it was pressed for. */
export type AboveNote =
  | { t: 'fetching' }
  | { t: 'fetch_failed' }
  | { t: 'running'; index: number; count: number }
  /** An example above was cut off, so this one didn't run. The runner's status says how. */
  | { t: 'unfinished'; example: ExamplePlace }
  | { t: 'ran'; count: number; errors: AboveError[] }
  | { t: 'already_ran' }
  | { t: 'none' }

/** An example above that is still to run, with the code to run: the reader's edit of it, or else the book's. */
export interface PendingExample {
  listing: ChapterListing
  code: string
}

/**
 * The examples above to run, in order. One that ran as it is now is left out, since running it twice could undo or
 * double what it did: a second `create table` fails, and a second `insert` adds its rows again.
 */
export const pendingAbove = (
  listings: readonly ChapterListing[],
  edits: ReadonlyMap<string, string>,
  hasRun: (key: string, code: string) => boolean,
): PendingExample[] =>
  listings
    .map((listing) => ({ listing, code: edits.get(listing.key) ?? listing.code }))
    .filter(({ listing, code }) => !hasRun(listing.key, code))

/**
 * Whether the examples after one that ended with `status` still run. An error doesn't stop them, as books show failing
 * code on purpose. Anything else took the session's state with it, or needs the reader.
 */
export const goesOn = (status: RunStatus): boolean => status === 'done' || status === 'error'

/** How a run ended, with its error when it ended with one. */
export interface Ending {
  status: RunStatus
  error: RunError | null
}

/** The run a runner has going. */
export interface CurrentRun {
  id: string
  code: string
  key: string
  /** Null for an example above, which shows nothing of its own; else what the status says went before this one. */
  shows: { above: AboveNote | null } | null
  output: Output
  timer?: ReturnType<typeof setTimeout>
  settle: (ending: Ending) => void
}

/** What a frame is sent to run `code`, which for TypeScript is the JavaScript it became. The engines come from `origin`. */
export const runRequest = (id: string, lang: RunLang, code: string, origin: string): RunRequest => ({
  kind: 'run',
  id,
  lang: lang === 'typescript' ? 'javascript' : lang,
  code,
  engineBase: isSessionLang(lang) ? engineBase(lang === 'python' ? 'python' : 'sqlite', origin) : '',
  imports: lang === 'python' ? { ...PYTHON_IMPORTS } : {},
})

/** Takes the run going, if there is one, out of `currentRun`, clears its timer, and tells who waits for it how it ended. */
export function takeRun(
  currentRun: { current: CurrentRun | null },
  status: RunStatus,
  error: RunError | null = null,
): CurrentRun | null {
  const run = currentRun.current
  if (run?.timer) clearTimeout(run.timer)
  currentRun.current = null
  run?.settle({ status, error })
  return run
}

/**
 * Runs the examples above one after another. Resolves with what they came to: a `done` when the example below them can
 * run, or else how the one that was cut off ended. Null once `ended` says the reader moved on, by Restart or by
 * closing the dialog, and then there is nothing more to say.
 */
export async function runPending(
  pending: readonly PendingExample[],
  {
    run,
    onProgress,
    ended,
  }: {
    run: (code: string, key: string) => Promise<Ending>
    onProgress: (index: number, count: number) => void
    ended: () => boolean
  },
): Promise<{ status: RunStatus; note: AboveNote } | null> {
  const errors: AboveError[] = []
  for (const [i, { listing, code }] of pending.entries()) {
    const { key, page, number } = listing
    onProgress(i + 1, pending.length)
    const { status, error } = await run(code, key)
    if (ended()) return null
    if (!goesOn(status)) return { status, note: { t: 'unfinished', example: { page, number } } }
    if (error) errors.push({ page, number, message: error.message.replace(/\n[\s\S]*/, '').trim() })
  }
  return { status: 'done', note: { t: 'ran', count: pending.length, errors } }
}

/** What a session knows an example by: its key, after its file's path where a session spans several files. */
export const noteKey = (noteScope: string | undefined, key: string): string =>
  noteScope === undefined ? key : `${noteScope}#${key}`
