import type { RunLang } from '~/shared/run-code/langs'
import type { RunStatus } from './run-messages'

/**
 * The rules of a run session: the languages whose examples share state while a book or repository is open, which
 * endings keep that state, and how long it lasts without a run. `use-run-session.ts` holds the frames they apply to.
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
