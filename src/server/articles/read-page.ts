import '@tanstack/react-start/server-only'
import { fork } from 'node:child_process'
import { createRequire } from 'node:module'
import type { DraftResult } from '../../shared/articles/article-draft.ts'
import { logError } from '../redact.ts'
import { enter, enterBy } from './pacing.ts'

/** What the child process is sent. */
export interface ReadRequest {
  html: string
  finalUrl: string
  title?: string
  /** When the child ends itself, if nothing else has. */
  limitMs: number
}

/** How long a page may take to read, starting the process included: an ordinary long one takes well under a second. */
const READ_TIMEOUT_MS = 10_000

/** The child's heap. A page of 5 MB needs a fraction of it, and one that needs more is given up on. */
const CHILD_HEAP_MB = 384

/**
 * The child's file, by the name `package.json` gives it under `imports`: Node runs it from source, and this resolves
 * the same from `src/` and from the build in `dist/server/`.
 */
const childFile = () => createRequire(import.meta.url).resolve('#read-child')

/** Runs the child over one page; null when it was given up on, with why already logged, and without the page's text. */
function runChild(page: Omit<ReadRequest, 'limitMs'>, timeoutMs: number): Promise<DraftResult | null> {
  return new Promise((resolve) => {
    const child = fork(childFile(), [], {
      env: {},
      execArgv: [`--max-old-space-size=${CHILD_HEAP_MB}`],
      /** A draft holds a Map, which JSON would lose. */
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    })
    let problem = ''
    let answer: DraftResult | null = null
    const giveUp = (why: string) => {
      problem ||= why
      child.kill('SIGKILL')
    }
    const timer = setTimeout(() => giveUp(`gave up after ${timeoutMs} ms`), timeoutMs)
    const settle = (why: string) => {
      clearTimeout(timer)
      if (!answer) logError('article read', new Error(problem || why))
      resolve(answer)
    }
    child.once('message', (message) => {
      answer = message as DraftResult
    })
    child.once('error', (error) => {
      giveUp(error.message)
      /** A process that never started has no exit to wait for. */
      if (child.pid === undefined) settle(error.message)
    })
    child.once('exit', (code, signal) => settle(`ended with ${signal ?? `code ${code}`}`))
    const request: ReadRequest = { ...page, limitMs: timeoutMs + 1_000 }
    child.send(request, (error) => {
      if (error) giveUp('took no message')
    })
  })
}

/**
 * Reads the article in a page's HTML, in a process of its own: HTML made to hang or exhaust the parser can do neither to
 * this server. `title` is put in place of the page's. A page given up on is `no_article`, as one with none is. With
 * every place to read one taken this answers `busy`, at once or when `placeBy` aborts.
 */
export async function readPage(
  html: string,
  finalUrl: string,
  { title, timeoutMs = READ_TIMEOUT_MS, placeBy }: { title?: string; timeoutMs?: number; placeBy?: AbortSignal } = {},
): Promise<DraftResult | 'busy'> {
  const release = placeBy ? await enterBy('read', placeBy) : enter('read')
  if (!release) return 'busy'
  try {
    return (await runChild({ html, finalUrl, title }, timeoutMs)) ?? { ok: false, problem: 'no_article' }
  } finally {
    release()
  }
}
