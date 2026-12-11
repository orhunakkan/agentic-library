import type { MessageDescriptor } from '@lingui/core'
import { useLingui } from '@lingui/react'
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { engineBase } from '~/shared/run-code/engines'
import type { RunLang } from '~/shared/run-code/langs'
import { PYTHON_IMPORTS } from '~/shared/run-code/python-packages'
import { hintFor, type RunStatus } from './run-messages'
import { isSessionLang, keepsFrame } from './run-session'
import { appendOutput, EMPTY_OUTPUT, type Output } from './sandbox/output'
import { ENGINE_LOAD_LIMIT, parseFrameMessage, RUN_TIME_LIMIT, type RunError } from './sandbox/protocol'
import { transpile } from './transpile'
import { createRunFrame, type RunFrame, type RunSession } from './use-run-session'

export interface RunnerState {
  status: RunStatus
  output: Output
  error: RunError | null
  hint: MessageDescriptor | null
  ms: number
  /** The Python packages being loaded, or that failed to load. */
  packages: string[]
}

const IDLE: RunnerState = { status: 'idle', output: EMPTY_OUTPUT, error: null, hint: null, ms: 0, packages: [] }

interface CurrentRun {
  id: string
  output: Output
  timer?: ReturnType<typeof setTimeout>
}

/** Takes the run going, if there is one, out of `currentRun`, and clears its timer. */
function takeRun(currentRun: RefObject<CurrentRun | null>): CurrentRun | null {
  const run = currentRun.current
  if (run?.timer) clearTimeout(run.timer)
  currentRun.current = null
  return run
}

/**
 * Runs examples in `lang`. Python and SQL run in the session's frame for the language, so their state carries over;
 * JavaScript and TypeScript get a new frame for each run, removed when it ends.
 */
export function useRunner(lang: RunLang, session: RunSession) {
  const [state, setState] = useState<RunnerState>(IDLE)
  /** The page's locale, which a hint listing Python's packages lists them in. */
  const locale = useRef('')
  locale.current = useLingui().i18n.locale
  const frame = useRef<RunFrame | null>(null)
  const currentRun = useRef<CurrentRun | null>(null)
  /** The frame whose leaving this runner listens for, and its listener, so it listens to one frame once. */
  const listening = useRef<{ frame: RunFrame; listener: () => void } | null>(null)
  const shared = isSessionLang(lang)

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
      const run = takeRun(currentRun)
      if (!(isSessionLang(lang) && keepsFrame(status))) removeFrame()
      setState((s) => ({ ...s, ...extra, status, output: run?.output ?? s.output }))
    },
    [lang, removeFrame],
  )

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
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
          if (packages) {
            if (run.timer) clearTimeout(run.timer)
            run.timer = setTimeout(() => end('packages_timeout'), ENGINE_LOAD_LIMIT)
          }
          setState((s) => ({ ...s, status: 'loading', packages: packages ?? s.packages }))
          return
        }
        case 'started':
          if (run.timer) clearTimeout(run.timer)
          run.timer = setTimeout(() => end('timeout'), RUN_TIME_LIMIT[lang])
          setState((s) => ({ ...s, status: 'running' }))
          return
        case 'output':
          run.output = appendOutput(run.output, message.entries)
          if (run.output.capped) end('capped')
          else setState((s) => ({ ...s, output: run.output }))
          return
        case 'done': {
          const error = message.error ?? null
          const hint = error ? hintFor(lang, error.message, session.place, locale.current) : null
          end(error ? 'error' : 'done', { error, hint, ms: message.ms })
          return
        }
        case 'failed':
          if (message.reason === 'packages') end('packages_failed')
          else end(message.reason === 'engine' ? 'engine_failed' : 'failed')
      }
    }
    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('message', onMessage)
      listening.current?.frame.leftListeners.delete(listening.current.listener)
      listening.current = null
      const run = takeRun(currentRun)
      /** A session's frame outlives the dialog, unless a run was going: its worker may never be free again. */
      if (run || !isSessionLang(lang)) removeFrame()
      else frame.current = null
      /** When the session changed under a run, the panel stays: it says the run stopped, as Stop would. */
      if (run) setState((s) => ({ ...s, status: 'stopped', output: run.output }))
    }
  }, [lang, session, end, removeFrame])

  const run = useCallback(
    async (code: string) => {
      if (currentRun.current) end('stopped')
      const id = crypto.randomUUID()
      const started: CurrentRun = { id, output: EMPTY_OUTPUT }
      currentRun.current = started
      setState({ ...IDLE, status: 'running' })
      let source = code
      if (lang === 'typescript') {
        const result = await transpile(code).catch(() => null)
        if (currentRun.current !== started) return
        if (!result) return end('failed')
        if (!result.ok) {
          started.output = appendOutput(EMPTY_OUTPUT, [
            { t: 'line', level: 'error', text: result.error.message, indent: 0 },
          ])
          return end('error', { error: result.error, hint: null })
        }
        source = result.code
      }
      const own = isSessionLang(lang) ? session.frame(lang) : createRunFrame()
      frame.current = own
      /** A frame that loaded another page stops the run going, and is let go, so the next run gets a new one. */
      if (listening.current?.frame !== own) {
        listening.current?.frame.leftListeners.delete(listening.current.listener)
        const listener = () => {
          if (frame.current !== own) return
          if (currentRun.current) end('left')
          else removeFrame()
        }
        own.leftListeners.add(listener)
        listening.current = { frame: own, listener }
      }
      started.timer = setTimeout(() => end(isSessionLang(lang) ? 'engine_failed' : 'failed'), ENGINE_LOAD_LIMIT)
      await own.ready
      if (currentRun.current !== started || frame.current !== own) return
      own.send({
        kind: 'run',
        id,
        lang: lang === 'typescript' ? 'javascript' : lang,
        code: source,
        engineBase: shared ? engineBase(lang === 'python' ? 'python' : 'sqlite', window.location.origin) : '',
        imports: lang === 'python' ? { ...PYTHON_IMPORTS } : {},
      })
    },
    [lang, session, shared, end, removeFrame],
  )

  const stop = useCallback(() => {
    if (currentRun.current) end('stopped')
  }, [end])

  /** Ends the session's frame for the language, and every variable or table in it, stopping any run. */
  const restart = useCallback(() => {
    takeRun(currentRun)
    frame.current = null
    if (isSessionLang(lang)) session.end(lang)
    setState({ ...IDLE, status: 'restarted' })
  }, [lang, session])

  const busy = state.status === 'running' || state.status === 'loading'
  return { ...state, busy, run, stop, restart }
}
