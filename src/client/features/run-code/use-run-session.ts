import { useEffect, useRef } from 'react'
import { SESSION_IDLE_LIMIT, type SessionLang, type SessionPlace } from './run-session'
import { FRAME_SANDBOX, frameHtml, RUN_FRAME_PATH } from './sandbox/frame-source'

/** A hidden, sandboxed frame that runs code in its worker, and resolves `ready` when it says so. */
export interface RunFrame {
  el: HTMLIFrameElement
  ready: Promise<void>
  markReady: () => void
}

export function createRunFrame(): RunFrame {
  const el = document.createElement('iframe')
  el.setAttribute('sandbox', FRAME_SANDBOX)
  el.hidden = true
  el.title = 'Code runner'
  el.referrerPolicy = 'no-referrer'
  el.setAttribute('data-testid', 'run-frame')
  /** The dev server and the component tests have no /run-frame route, and send no enforced page policy. */
  if (import.meta.env.PROD) el.src = RUN_FRAME_PATH
  else el.srcdoc = frameHtml(window.location.origin)
  let markReady = () => {}
  const ready = new Promise<void>((resolve) => {
    markReady = resolve
  })
  document.body.append(el)
  return { el, ready, markReady }
}

/**
 * The frames whose state a book's (or a repository's) Python and SQL examples share: one per language, kept between
 * runs and when the dialog closes, so a variable or a table one example makes is there for the next.
 */
export interface RunSession {
  /** The book or repository whose examples share it. */
  scope: string
  place: SessionPlace
  /** The language's frame, made if there is none. Asking for it restarts its idle clock. */
  frame(lang: SessionLang): RunFrame
  /** Whether `frame` is still the language's frame. */
  owns(lang: SessionLang, frame: RunFrame): boolean
  /** Removes the language's frame, and with it every variable or table its examples made. */
  end(lang: SessionLang): void
}

interface Held {
  frame: RunFrame
  idle: ReturnType<typeof setTimeout>
}

/**
 * A session for the examples in `scope`, made again when it changes. Its frames are removed when the scope changes or
 * the session unmounts, when a runner ends one (Restart, a timeout, Stop), and after `SESSION_IDLE_LIMIT` without a
 * run: they hold Pyodide's memory, so they mustn't outlive the book.
 */
export function useRunSession(scope: string, place: SessionPlace): RunSession {
  /** Held in a ref, not a memo, which React may discard: the session owns frames, so it must stay the one in use. */
  const held = useRef<{ session: RunSession; endAll: () => void } | null>(null)
  if (held.current?.session.scope !== scope || held.current.session.place !== place)
    held.current = makeSession(scope, place)
  const { session, endAll } = held.current
  useEffect(() => endAll, [endAll])
  return session
}

/** A session with no frames yet. Frames are made only when a run asks, so one made in a render React drops holds none. */
function makeSession(scope: string, place: SessionPlace): { session: RunSession; endAll: () => void } {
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
      const current = held.get(lang)
      if (current) clearTimeout(current.idle)
      const frame = current?.frame ?? createRunFrame()
      held.set(lang, { frame, idle: setTimeout(() => end(lang), SESSION_IDLE_LIMIT) })
      return frame
    },
    owns: (lang, frame) => held.get(lang)?.frame === frame,
    end,
  }
  return { session, endAll: () => [...held.keys()].forEach(end) }
}
