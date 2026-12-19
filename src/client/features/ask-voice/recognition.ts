import type { Timers } from '~/client/features/read-aloud/speaker'
import { collapse } from '~/shared/read-aloud/sentences'

export const MAX_LISTEN_MS = 30_000
/** How long a conversation waits for the reader to start a question before it ends. */
export const CONVERSATION_SILENCE_MS = 8_000
export const INSTALL_TIMEOUT_MS = 180_000
export const ERROR_GRACE_MS = 1_500
/** How long a recognition taken from standby waits after the reader's last new words before it stops itself. */
export const TAKEN_QUIET_MS = 1_500

export type Mode = 'local' | 'downloadable' | 'online' | 'none'

export type Availability = 'available' | 'downloadable' | 'downloading' | 'unavailable'

export interface RecognitionOptions {
  langs: string[]
  processLocally: boolean
}

interface Alternative {
  transcript: string
}

export interface ResultListLike {
  length: number
  [index: number]: { isFinal: boolean; length: number; [index: number]: Alternative }
}

export interface RecognitionLike {
  lang: string
  interimResults: boolean
  continuous: boolean
  maxAlternatives: number
  processLocally?: boolean
  onstart: (() => void) | null
  onresult: ((event: { results: ResultListLike }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  /** Listens to `track` where given, a microphone the page already has; to the default microphone otherwise. */
  start: (track?: MediaStreamTrack) => void
  stop: () => void
  abort: () => void
}

export interface RecognitionCtor {
  new (): RecognitionLike
  available?: (options: RecognitionOptions) => Promise<Availability>
  install?: (options: RecognitionOptions) => Promise<boolean>
}

export interface RecognitionDeps {
  ctor: RecognitionCtor
  timers: Timers
}

export interface ListenHandlers {
  onInterim: (text: string) => void
  onFinal: (text: string) => void
  onError: (code: string) => void
  /** The browser ended the recognition itself, as when another page or app takes the microphone. */
  onAborted?: () => void
}

export interface ListenOptions extends ListenHandlers {
  local: boolean
  /** Gives up with `no-speech` when nothing has been heard this long after it started to listen. */
  giveUpAfterMs?: number
  /** The microphone to listen to, rather than the one the browser opens itself. */
  track?: MediaStreamTrack
  /**
   * Listens on and on while Folio speaks, with no cap, telling what it hears, until `take()` makes it the reader's
   * question. Only its handlers see what it hears before then.
   */
  standby?: boolean
}

export interface Session {
  stop: () => void
  abort: () => void
  /** Makes a standby recognition the reader's question: from now it stops itself as a question ends. */
  take: () => void
}

export interface Recognition {
  mode: (lang: string) => Promise<Mode>
  online: (lang: string) => Promise<boolean>
  install: (lang: string) => Promise<boolean>
  listen: (lang: string, options: ListenOptions) => Session
}

export function browserRecognition(scope: Record<string, unknown> = globalThis as never): RecognitionCtor | null {
  const ctor = scope.SpeechRecognition ?? scope.webkitSpeechRecognition
  return typeof ctor === 'function' ? (ctor as RecognitionCtor) : null
}

export function heardText(results: ResultListLike): string {
  return collapse(Array.from(results, (result) => result?.[0]?.transcript ?? '').join(' '))
}

export function vendorOf(userAgent: string): 'Google' | 'Microsoft' | 'Apple' | null {
  if (/iPhone|iPad|iPod/.test(userAgent)) return 'Apple'
  if (/Edg(e|A|iOS)?\//.test(userAgent)) return 'Microsoft'
  if (/Firefox\/|FxiOS|OPR\/|SamsungBrowser/.test(userAgent)) return null
  if (/Chrome\/|CriOS/.test(userAgent)) return 'Google'
  if (/Safari\//.test(userAgent) && /Macintosh/.test(userAgent)) return 'Apple'
  return null
}

/** The promise `make` gave the first time `lang` was asked for, given again every later time. */
function cachedFor<T>(cache: Map<string, Promise<T>>, lang: string, make: () => Promise<T>): Promise<T> {
  let found = cache.get(lang)
  if (!found) {
    found = make()
    cache.set(lang, found)
  }
  return found
}

interface Timer {
  set: (fn: () => void, ms: number) => void
  setOnce: (fn: () => void, ms: number) => void
  clear: () => void
}

/** One cancellable timeout: keeps explicit null checks so a handle of `0` clears too. */
function createTimer(timers: Timers): Timer {
  let id: unknown = null
  const clear = () => {
    if (id !== null) timers.clearTimeout(id)
    id = null
  }
  const set = (fn: () => void, ms: number) => {
    clear()
    id = timers.setTimeout(fn, ms)
  }
  const setOnce = (fn: () => void, ms: number) => {
    if (id === null) id = timers.setTimeout(fn, ms)
  }
  return { set, setOnce, clear }
}

function configureRecognition(ctor: RecognitionCtor, lang: string, options: ListenOptions): RecognitionLike {
  const recognition = new ctor()
  recognition.lang = lang
  recognition.interimResults = true
  recognition.continuous = options.standby === true
  recognition.maxAlternatives = 1
  if (options.local) recognition.processLocally = true
  return recognition
}

function detachRecognition(recognition: RecognitionLike): void {
  recognition.onstart = null
  recognition.onresult = null
  recognition.onerror = null
  recognition.onend = null
}

function startListening(
  ctor: RecognitionCtor,
  timers: Timers,
  lang: string,
  options: ListenOptions,
  onDone: () => void,
): Session {
  const recognition = configureRecognition(ctor, lang, options)
  let heard = ''
  let error: string | null = null
  let done = false
  let aborted = false
  let taken = false
  const cap = createTimer(timers)
  const quiet = createTimer(timers)
  const grace = createTimer(timers)
  const silence = createTimer(timers)
  const allTimers = [cap, quiet, grace, silence]
  const stopRecognition = () => recognition.stop()
  if (!options.standby) cap.set(stopRecognition, MAX_LISTEN_MS)

  const finish = () => {
    if (done) return
    done = true
    for (const timer of allTimers) timer.clear()
    onDone()
    detachRecognition(recognition)
    if (aborted) return
    if (error === 'aborted') options.onAborted?.()
    else if (error) options.onError(error)
    else options.onFinal(heard)
  }

  const giveUp = () => {
    error = 'no-speech'
    finish()
    recognition.abort()
  }

  /** Counted from here rather than from `start()`, so a permission prompt doesn't use the wait up. */
  recognition.onstart = () => {
    if (options.giveUpAfterMs !== undefined && !heard) silence.setOnce(giveUp, options.giveUpAfterMs)
  }
  recognition.onresult = (event) => {
    if (done) return
    const before = heard
    heard = heardText(event.results)
    if (heard) silence.clear()
    if (taken && heard !== before) quiet.set(stopRecognition, TAKEN_QUIET_MS)
    options.onInterim(heard)
  }
  recognition.onerror = (event) => {
    if (done) return
    error = event.error || 'failed'
    grace.setOnce(finish, ERROR_GRACE_MS)
  }
  recognition.onend = finish

  const session: Session = {
    stop: () => {
      if (!done) recognition.stop()
    },
    abort: () => {
      if (done) return
      aborted = true
      finish()
      recognition.abort()
    },
    take: () => {
      if (done || taken) return
      taken = true
      cap.setOnce(stopRecognition, MAX_LISTEN_MS)
      quiet.set(stopRecognition, TAKEN_QUIET_MS)
    },
  }
  try {
    if (options.track) recognition.start(options.track)
    else recognition.start()
  } catch {
    error = 'failed'
    timers.setTimeout(finish, 0)
  }
  return session
}

export function createRecognition(deps: RecognitionDeps): Recognition {
  const { ctor, timers } = deps
  const modes = new Map<string, Promise<Mode>>()
  const onlines = new Map<string, Promise<boolean>>()
  let open: Session | null = null

  const availability = async (lang: string, processLocally: boolean): Promise<Availability | 'failed'> => {
    try {
      return (await ctor.available?.({ langs: [lang], processLocally })) ?? 'failed'
    } catch {
      return 'failed'
    }
  }

  const detectMode = async (lang: string): Promise<Mode> => {
    if (typeof ctor.available !== 'function') return 'online'
    const local = await availability(lang, true)
    if (local === 'available') return 'local'
    if (local === 'downloadable' || local === 'downloading') return 'downloadable'
    return (await online(lang)) ? 'online' : 'none'
  }

  const online = (lang: string) =>
    cachedFor(onlines, lang, () =>
      typeof ctor.available === 'function'
        ? availability(lang, false).then((a) => a !== 'unavailable' && a !== 'failed')
        : Promise.resolve(true),
    )

  const mode = (lang: string) => cachedFor(modes, lang, () => detectMode(lang))

  const install = (lang: string): Promise<boolean> => {
    if (typeof ctor.install !== 'function') return Promise.resolve(false)
    let asked: Promise<boolean>
    try {
      asked = ctor.install({ langs: [lang], processLocally: true }).then((ok) => ok === true)
    } catch {
      return Promise.resolve(false)
    }
    let timer: unknown
    const timeout = new Promise<boolean>((done) => {
      timer = timers.setTimeout(() => done(false), INSTALL_TIMEOUT_MS)
    })
    return Promise.race([asked.catch(() => false), timeout]).then((ok) => {
      timers.clearTimeout(timer)
      if (ok) modes.set(lang, Promise.resolve('local'))
      return ok
    })
  }

  const listen = (lang: string, options: ListenOptions): Session => {
    open?.abort()
    let finished = false
    let session: Session | null = null
    session = startListening(ctor, timers, lang, options, () => {
      finished = true
      if (open === session) open = null
    })
    if (!finished) open = session
    return session
  }

  return { mode, online, install, listen }
}
