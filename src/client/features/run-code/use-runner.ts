import type { MessageDescriptor } from '@lingui/core'
import { useLingui } from '@lingui/react'
import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from 'react'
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
  type SessionLang,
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

function resolveRunSource(lang: RunLang, code: string): TranspileOutcome | Promise<TranspileOutcome> {
  return lang === 'typescript' ? transpileTypeScript(code) : { kind: 'ok', code }
}

interface FrameMessageContext {
  lang: RunLang
  session: RunSession
  run: CurrentRun
  options: RunnerOptions
  locale: string
  armTimeout: (run: CurrentRun, status: RunStatus, ms: number) => void
  end: (status: RunStatus, extra?: Partial<RunnerState>) => void
  setState: Dispatch<SetStateAction<RunnerState>>
}

function dispatchFrameMessage(message: Exclude<FrameMessage, { kind: 'ready' }>, context: FrameMessageContext): void {
  const { lang, session, run, options, locale, armTimeout, end, setState } = context
  switch (message.kind) {
    case 'loading': {
      const packages = message.packages
      if (packages) armTimeout(run, 'packages_timeout', ENGINE_LOAD_LIMIT)
      setState((previous) => ({ ...previous, status: 'loading', packages: packages ?? previous.packages }))
      return
    }
    case 'started':
      armTimeout(run, 'timeout', RUN_TIME_LIMIT[lang])
      setState((previous) => ({ ...previous, status: 'running' }))
      return
    case 'output':
      run.output = appendOutput(run.output, message.entries)
      if (run.output.capped) end('capped')
      else if (run.shows) setState((previous) => ({ ...previous, output: run.output }))
      return
    case 'done': {
      const error = message.error ?? null
      const { noteScope, offersAbove = false } = options
      /** Those who ran the examples above already needn't be told they can. */
      const couldRunAbove = offersAbove && run.shows?.above === null
      const hints = error ? hintFor(lang, error.message, session.place, locale, couldRunAbove) : []
      if (!error && isSessionLang(lang)) session.noteRun(lang, noteKey(noteScope, run.key), run.code)
      end(error ? 'error' : 'done', { error, hints, ms: message.ms })
      return
    }
    case 'failed':
      end(FAILED_STATUS[message.reason])
  }
}

interface AboveActions {
  clearGoingAbove: () => void
  setState: Dispatch<SetStateAction<RunnerState>>
  runTarget: (above: AboveNote) => Promise<Ending>
}

async function applyAboveOutcome(outcome: AboveOutcome, actions: AboveActions): Promise<void> {
  if (outcome.kind === 'aborted') return
  actions.clearGoingAbove()
  if (outcome.kind === 'fetch_failed') {
    actions.setState({ ...IDLE, above: { t: 'fetch_failed' } })
    return
  }
  if (outcome.kind === 'stopped') {
    actions.setState((previous) => ({
      ...IDLE,
      status: outcome.status,
      packages: previous.packages,
      above: outcome.note,
    }))
    return
  }
  await actions.runTarget(outcome.note)
}

function useFrameSlot(lang: RunLang, session: RunSession) {
  const frame = useRef<RunFrame | null>(null)
  /** The frame whose leaving this runner listens for, and its listener, so it listens to one frame once. */
  const listening = useRef<{ frame: RunFrame; listener: () => void } | null>(null)

  const detachLeftListener = useCallback(() => {
    listening.current?.frame.leftListeners.delete(listening.current.listener)
    listening.current = null
  }, [])

  /** Removes the frame this runner last used: for Python and SQL, the session's, if it still is. */
  const removeFrame = useCallback(() => {
    const own = frame.current
    frame.current = null
    if (!own) return
    if (!isSessionLang(lang)) own.el.remove()
    else if (session.owns(lang, own)) session.end(lang)
  }, [lang, session])

  /** A frame that loaded another page stops the run going, and is let go, so the next run gets a new one. */
  const watchFrame = useCallback(
    (own: RunFrame, onLeft: () => void) => {
      if (listening.current?.frame === own) return
      detachLeftListener()
      const listener = () => {
        if (frame.current !== own) return
        onLeft()
      }
      own.leftListeners.add(listener)
      listening.current = { frame: own, listener }
    },
    [detachLeftListener],
  )

  return { frame, removeFrame, detachLeftListener, watchFrame }
}

type AboveOutcome =
  | { kind: 'aborted' }
  | { kind: 'fetch_failed' }
  | { kind: 'stopped'; status: RunStatus; note: AboveNote }
  | { kind: 'ready'; note: AboveNote }

async function runExamplesAbove({
  lang,
  session,
  noteScope,
  load,
  edits,
  start,
  onProgress,
  ended,
}: {
  lang: SessionLang
  session: RunSession
  noteScope: string | undefined
  load: RunAbove['load']
  edits: RunAbove['edits']
  start: (code: string, key: string, shows: CurrentRun['shows']) => Promise<Ending>
  onProgress: (index: number, count: number) => void
  ended: () => boolean
}): Promise<AboveOutcome> {
  const listings = await load().catch(() => null)
  if (ended()) return { kind: 'aborted' }
  if (!listings) return { kind: 'fetch_failed' }
  const pending = pendingAbove(listings, edits, (above, its) => session.hasRun(lang, noteKey(noteScope, above), its))
  if (!pending.length) return { kind: 'ready', note: { t: listings.length ? 'already_ran' : 'none' } }
  const outcome = await runPending(pending, {
    run: (above, its) => start(above, its, null),
    onProgress,
    ended,
  })
  if (!outcome) return { kind: 'aborted' }
  if (outcome.status !== 'done') return { kind: 'stopped', status: outcome.status, note: outcome.note }
  return { kind: 'ready', note: outcome.note }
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
  const { frame, removeFrame, detachLeftListener, watchFrame } = useFrameSlot(lang, session)
  const currentRun = useRef<CurrentRun | null>(null)
  /** The “Run all above, then this” going through the examples above: a new object each time, and null once it ends. */
  const goingAbove = useRef<object | null>(null)

  const end = useCallback(
    (status: RunStatus, extra: Partial<RunnerState> = {}) => {
      const run = takeRun(currentRun, status, extra.error)
      if (!(isSessionLang(lang) && keepsFrame(status))) removeFrame()
      /** `runAbove` waits for an example above, and says what comes of it. */
      if (run && !run.shows) return
      setState((previous) => ({ ...previous, ...extra, status, output: run?.output ?? previous.output }))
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
      dispatchFrameMessage(message, {
        lang,
        session,
        run,
        options: latestOptions.current,
        locale: locale.current,
        armTimeout,
        end,
        setState,
      })
    },
    [lang, session, frame, end, armTimeout],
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
      if (run?.shows) setState((previous) => ({ ...previous, status: 'stopped', output: run.output }))
      else if (wasGoing) setState({ ...IDLE, status: 'stopped' })
    }
  }, [lang, frame, handleFrameMessage, detachLeftListener, removeFrame])

  /** Sends a run to its frame. It ends through `end`, or by being taken out of `currentRun`. */
  const send = useCallback(
    async (started: CurrentRun) => {
      const resolved = resolveRunSource(lang, started.code)
      const outcome = resolved instanceof Promise ? await resolved : resolved
      if (currentRun.current !== started) return
      if (outcome.kind === 'failed') return end('failed')
      if (outcome.kind === 'error') {
        started.output = outcome.output
        return end('error', { error: outcome.error })
      }
      const own = isSessionLang(lang) ? session.frame(lang) : createRunFrame()
      frame.current = own
      watchFrame(own, () => {
        if (currentRun.current) end('left')
        else removeFrame()
      })
      armTimeout(started, isSessionLang(lang) ? 'engine_failed' : 'failed', ENGINE_LOAD_LIMIT)
      await own.ready
      if (currentRun.current !== started || frame.current !== own) return
      own.send(runRequest(started.id, lang, outcome.code, window.location.origin))
    },
    [lang, session, frame, end, watchFrame, removeFrame, armTimeout],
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
      setState({ ...IDLE, status: 'running', above: { t: 'fetching' } })
      const outcome = await runExamplesAbove({
        lang,
        session,
        noteScope: latestOptions.current.noteScope,
        load,
        edits,
        start,
        onProgress: (index, count) =>
          setState((previous) => ({ ...previous, status: 'running', above: { t: 'running', index, count } })),
        ended: () => goingAbove.current !== own,
      })
      await applyAboveOutcome(outcome, {
        clearGoingAbove: () => {
          goingAbove.current = null
        },
        setState,
        runTarget: (above) => start(code, key, { above }),
      })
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
  }, [lang, session, frame])

  const busy = state.status === 'running' || state.status === 'loading'
  return { ...state, busy, run, runAbove, stop, restart }
}
