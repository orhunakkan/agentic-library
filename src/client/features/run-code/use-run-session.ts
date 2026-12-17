import { useEffect, useRef } from 'react'
import { makeSession, type RunSession, type SessionPlace } from './run-session'
import { FRAME_SANDBOX, frameHtml, RUN_FRAME_PATH } from './sandbox/frame-source'
import type { RunRequest } from './sandbox/protocol'

/** A hidden, sandboxed frame that runs code in its worker, and resolves `ready` when it says so. */
export interface RunFrame {
  el: HTMLIFrameElement
  ready: Promise<void>
  markReady: () => void
  /** Sends a run through the frame's port, which only the document Folio loaded holds; nothing once it has left. */
  send: (request: RunRequest) => void
  /** Whether the frame loaded another page since Folio's, so it can never run anything again. */
  left: boolean
  /**
   * Called once if the frame loads another page. A session's frame serves every example in the book, so each runner
   * that used it listens, and stops its run and lets the frame go.
   */
  leftListeners: Set<() => void>
}

/**
 * Makes a run frame. At its first load the page hands it one end of a MessageChannel and keeps the other, and every
 * run goes through that: a page that took the frame's place later, whatever sent it there, never receives one, as it
 * would a message posted to the frame's window with target `'*'` (an opaque origin can be targeted no other way). Any
 * later load means the frame navigated away: it is marked as left and its port closed.
 */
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
  const channel = new MessageChannel()
  const frame: RunFrame = {
    el,
    ready,
    markReady,
    send: (request) => {
      if (!frame.left) channel.port1.postMessage(request)
    },
    left: false,
    leftListeners: new Set(),
  }
  let loads = 0
  el.addEventListener('load', () => {
    loads += 1
    if (loads === 1) {
      el.contentWindow?.postMessage({ kind: 'connect' }, '*', [channel.port2])
      return
    }
    if (frame.left) return
    frame.left = true
    channel.port1.close()
    for (const listener of frame.leftListeners) listener()
  })
  document.body.append(el)
  return frame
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
    held.current = makeSession(scope, place, createRunFrame)
  const { session, endAll } = held.current
  useEffect(() => endAll, [endAll])
  return session
}
