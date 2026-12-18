import type { MessageDescriptor } from '@lingui/core'
import { useLingui } from '@lingui/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { RunLang } from '~/shared/run-code/langs'
import type { ChapterListing } from '~/shared/run-code/listings'
import { hintFor, type RunStatus } from './run-messages'
import {
  type AboveNote,
  type CurrentRun,
  type Ending,
  isSessionLang,
  keepsFrame,
  noteKey,
  pendingAbove,
  type RunSession,
  runPending,
  runRequest,
  takeRun,
} from './run-session'
import { appendOutput, EMPTY_OUTPUT, type Output } from './sandbox/output'
import {
  ENGINE_LOAD_LIMIT,
  type FrameMessage,
  parseFrameMessage,
  RUN_TIME_LIMIT,
  type RunError,
} from './sandbox/protocol'
import { transpile } from './transpile'
import { createRunFrame, type RunFrame } from './use-run-session'

export interface RunnerState {
  status: RunStatus
  output: Output
  error: RunError | null
  /** What may help after an error: a sentence or two, or none. */
  hints: readonly MessageDescriptor[]
  ms: number
  /** The Python packages being loaded, or that failed to load. */
  packages: string[]
  /** Where “Run all above, then this” has got to, or what it ran first; null for a run by itself. */
  above: AboveNote | null
}

const IDLE: RunnerState = {
  status: 'idle',
  output: EMPTY_OUTPUT,
  error: null,
  hints: [],
  ms: 0,
  packages: [],
  above: null,
}

export interface RunnerOptions {
  /** What tells this example's key from the same key elsewhere in its session: in a repository, its file's path. */
  noteScope?: string
  /** Whether the reader can run the examples above this one first. */
  offersAbove?: boolean
}

/** What “Run all above, then this” runs: the listings `load` gives, as the reader edited them, then this example. */
export interface RunAbove {
  load: () => Promise<readonly ChapterListing[]>
  edits: ReadonlyMap<string, string>
  code: string
  key: string
}

type FailedReason = Extract<FrameMessage, { kind: 'failed' }>['reason']

const FAILED_STATUS = {
  packages: 'packages_failed',
  engine: 'engine_failed',
  worker: 'failed',
} as const satisfies Record<FailedReason, RunStatus>

type TranspileOutcome =
  | { kind: 'ok'; code: string }
  | { kind: 'failed' }
  | { kind: 'error'; error: RunError; output: Output }

async function transpileTypeScript(code: string): Promise<TranspileOutcome> {
  const result = await transpile(code).catch(() => null)
  if (!result) return { kind: 'failed' }
  if (!result.ok) {
    return {
      kind: 'error',
      error: result.error,
      output: appendOutput(EMPTY_OUTPUT, [{ t: 'line', level: 'error', text: result.error.message, indent: 0 }]),
    }
  }
  return { kind: 'ok', code: result.code }
}

/**
 * Runs examples in `lang`. Python and SQL run in the session's frame for the language, so their state carries over;
 * JavaScript and TypeScript get a new frame for each run, removed when it ends.
 */
export function useRunner(lang: RunLang, session: RunSession, options: RunnerOptions = {}) {
  const [state, setState] = useState<RunnerState>(IDLE)
  /** The page's locale, which a hint listing Python's packages lists them in. */
  const locale = useRef('')
  locale.current = useLingui().i18n.locale
  /** Held in a ref, as the locale is, so a new object each render doesn't start the listener again and end a run. */
  const latestOptions = useRef(options)
  latestOptions.current = options
  const frame = useRef<RunFrame | null>(null)
  const currentRun = useRef<CurrentRun | null>(null)
  /** The “Run all above, then this” going through the examples above: a new object each time, and null once it ends. */
  const goingAbove = useRef<object | null>(null)
  /** The frame whose leaving this runner listens for, and its listener, so it listens to one frame once. */
  const listening = useRef<{ frame: RunFrame; listener: () => void } | null>(null)

  /** Removes the frame this runner last used: for Python and SQL, the session's, if it still is. */
  const removeFrame = useCallback(() => {
    const own = frame.current
    frame.current = null
    if (!own) return
    if (!isSessionLang(lang)) own.el.remove()
    else if (session.owns(lang, own)) session.end(lang)
  }, [lang, session])

  const end = useCallback(
    (status: RunStatus, extra: Partial<RunnerState> = {}) => {
      const run = takeRun(currentRun, status, extra.error)
      if (!(isSessionLang(lang) && keepsFrame(status))) removeFrame()
      /** `runAbove` waits for an example above, and says what comes of it. */
      if (run && !run.shows) return
      setState((s) => ({ ...s, ...extra, status, output: run?.output ?? s.output }))
    },
    [lang, removeFrame],
  )

  const armTimeout = useCallback(
    (run: CurrentRun, status: RunStatus, ms: number) => {
      if (run.timer) clearTimeout(run.timer)
      run.timer = setTimeout(() => end(status), ms)
    },
    [end],
  )

  const detachLeftListener = useCallback(() => {
    listening.current?.frame.leftListeners.delete(listening.current.listener)
    listening.current = null
  }, [])

  /** A frame that loaded another page stops the run going, and is let go, so the next run gets a new one. */
  const watchFrame = useCallback(
    (own: RunFrame) => {
      if (listening.current?.frame === own) return
      detachLeftListener()
      const listener = () => {
        if (frame.current !== own) return
        if (currentRun.current) end('left')
        else removeFrame()
      }
      own.leftListeners.add(listener)
      listening.current = { frame: own, listener }
    },
    [detachLeftListener, end, removeFrame],
  )

  const handleFrameMessage = useCallback(
    (event: MessageEvent) => {
      const own = frame.current
      if (!own || event.source !== own.el.contentWindow) return
      const message = parseFrameMessage(event.data)
      if (!message) return
      if (message.kind === 'ready') {
        own.markReady()
        return
      }
      const run = currentRun.current
      if (!run || message.id !== run.id) return
      switch (message.kind) {
        case 'loading': {
          const packages = message.packages
          if (packages) armTimeout(run, 'packages_timeout', ENGINE_LOAD_LIMIT)
          setState((s) => ({ ...s, status: 'loading', packages: packages ?? s.packages }))
          return
        }
        case 'started':
          armTimeout(run, 'timeout', RUN_TIME_LIMIT[lang])
          setState((s) => ({ ...s, status: 'running' }))
          return
        case 'output':
          run.output = appendOutput(run.output, message.entries)
          if (run.output.capped) end('capped')
          else if (run.shows) setState((s) => ({ ...s, output: run.output }))
          return
        case 'done': {
          const error = message.error ?? null
          const { noteScope, offersAbove = false } = latestOptions.current
          /** Those who ran the examples above already needn't be told they can. */
          const couldRunAbove = offersAbove && run.shows?.above === null
          const hints = error ? hintFor(lang, error.message, session.place, locale.current, couldRunAbove) : []
          if (!error && isSessionLang(lang)) session.noteRun(lang, noteKey(noteScope, run.key), run.code)
          end(error ? 'error' : 'done', { error, hints, ms: message.ms })
          return
        }
        case 'failed':
          end(FAILED_STATUS[message.reason])
      }
    },
    [lang, session, end, armTimeout],
  )

  useEffect(() => {
    window.addEventListener('message', handleFrameMessage)
    return () => {
      window.removeEventListener('message', handleFrameMessage)
      detachLeftListener()
      const wasGoing = goingAbove.current !== null
      goingAbove.current = null
      const run = takeRun(currentRun, 'stopped')
      /** A session's frame outlives the dialog, unless a run was going: its worker may never be free again. */
      if (run || !isSessionLang(lang)) removeFrame()
      else frame.current = null
      /** When the session changed under a run, the panel stays: it says the run stopped, as Stop would. */
      if (run?.shows) setState((s) => ({ ...s, status: 'stopped', output: run.output }))
      else if (wasGoing) setState({ ...IDLE, status: 'stopped' })
    }
  }, [lang, handleFrameMessage, detachLeftListener, removeFrame])

  /** Sends a run to its frame. It ends through `end`, or by being taken out of `currentRun`. */
  const send = useCallback(
    async (started: CurrentRun) => {
      let source = started.code
      if (lang === 'typescript') {
        const outcome = await transpileTypeScript(started.code)
        if (currentRun.current !== started) return
        if (outcome.kind === 'failed') return end('failed')
        if (outcome.kind === 'error') {
          started.output = outcome.output
          return end('error', { error: outcome.error })
        }
        source = outcome.code
      }
      const own = isSessionLang(lang) ? session.frame(lang) : createRunFrame()
      frame.current = own
      watchFrame(own)
      armTimeout(started, isSessionLang(lang) ? 'engine_failed' : 'failed', ENGINE_LOAD_LIMIT)
      await own.ready
      if (currentRun.current !== started || frame.current !== own) return
      own.send(runRequest(started.id, lang, source, window.location.origin))
    },
    [lang, session, end, watchFrame, armTimeout],
  )

  /** Runs `code`, and resolves once it ends, however it ends. */
  const start = useCallback(
    (code: string, key: string, shows: CurrentRun['shows']): Promise<Ending> => {
      if (currentRun.current) end('stopped')
      const { promise, resolve } = Promise.withResolvers<Ending>()
      const started = { id: crypto.randomUUID(), code, key, shows, output: EMPTY_OUTPUT, settle: resolve }
      currentRun.current = started
      if (shows) setState({ ...IDLE, status: 'running', above: shows.above })
      void send(started)
      return promise
    },
    [end, send],
  )

  const run = useCallback(
    async (code: string, key: string): Promise<RunStatus> => {
      goingAbove.current = null
      return (await start(code, key, { above: null })).status
    },
    [start],
  )

  /**
   * Runs the examples above that haven't run as they are now, one after another and showing only how far it has got,
   * and then this one. One that ends with an error doesn't stop it; one that is cut off does, and then this one
   * doesn't run. Stop, Restart, another run and closing the dialog each end it.
   */
  const runAbove = useCallback(
    async ({ load, edits, code, key }: RunAbove): Promise<void> => {
      if (!isSessionLang(lang)) return
      if (currentRun.current) end('stopped')
      const own = {}
      goingAbove.current = own
      const ended = () => goingAbove.current !== own
      setState({ ...IDLE, status: 'running', above: { t: 'fetching' } })
      const listings = await load().catch(() => null)
      if (ended()) return
      if (!listings) {
        goingAbove.current = null
        setState({ ...IDLE, above: { t: 'fetch_failed' } })
        return
      }
      const { noteScope } = latestOptions.current
      const pending = pendingAbove(listings, edits, (above, its) =>
        session.hasRun(lang, noteKey(noteScope, above), its),
      )
      let first: AboveNote = { t: listings.length ? 'already_ran' : 'none' }
      if (pending.length) {
        const outcome = await runPending(pending, {
          run: (above, its) => start(above, its, null),
          onProgress: (index, count) =>
            setState((s) => ({ ...s, status: 'running', above: { t: 'running', index, count } })),
          ended,
        })
        if (!outcome) return
        first = outcome.note
        if (outcome.status !== 'done') {
          goingAbove.current = null
          setState((s) => ({ ...IDLE, status: outcome.status, packages: s.packages, above: first }))
          return
        }
      }
      goingAbove.current = null
      await start(code, key, { above: first })
    },
    [lang, session, end, start],
  )

  const stop = useCallback(() => {
    /** With an example going, above or not, its ending says the rest. */
    if (currentRun.current) return end('stopped')
    if (!goingAbove.current) return
    goingAbove.current = null
    setState({ ...IDLE, status: 'stopped' })
  }, [end])

  /** Ends the session's frame for the language, and every variable or table in it, stopping any run. */
  const restart = useCallback(() => {
    goingAbove.current = null
    takeRun(currentRun, 'restarted')
    frame.current = null
    if (isSessionLang(lang)) session.end(lang)
    setState({ ...IDLE, status: 'restarted' })
  }, [lang, session])

  const busy = state.status === 'running' || state.status === 'loading'
  return { ...state, busy, run, runAbove, stop, restart }
}
