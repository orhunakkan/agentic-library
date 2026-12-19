import { isBookSlug } from '~/shared/content/book-slug'
import {
  IDLE_MS,
  MAX_LISTENING_STEP_MS,
  MAX_READING_STEP_MS,
  MAX_SESSION_SECONDS,
  MAX_SESSION_WORDS,
  SESSION_GAP_MS,
} from '~/shared/reading-stats/contract'
import { dayIn } from '~/shared/reading-stats/days'
import type { TimeWrite } from '~/shared/sync/sync'

export interface TrackerDeps {
  now: () => number
  newId: () => string
  zone: () => string
  add: (item: TimeWrite) => void
}

export interface Tracker {
  setAccount: (name: string | null) => void
  setReading: (onReaderPage: boolean) => void
  setVisible: (visible: boolean) => void
  /** The book open in the reader, or null. */
  setBook: (slug: string | null) => void
  setListening: (playing: boolean, book: string | null) => void
  /** A page of `book` read through, with the seconds it took, added to the reading session when it is that book's. */
  addWords: (book: string, words: number, seconds: number) => void
  activity: () => void
  tick: () => void
}

interface Session {
  id: string
  kind: TimeWrite['kind']
  day: string
  book: string | null
  startedAt: number
  /** When time was last added to the session, to cut it after a long pause. */
  lastCountedAt: number
  ms: number
  sent: number
  words: number
  wordMs: number
  sentWords: number
}

/** The server refuses a batch over one bad slug, so anything that isn't a book's slug is sent as no book. */
const bookOf = (slug: string | null): string | null => (isBookSlug(slug) ? slug : null)

const MAX_SESSION_MS = MAX_SESSION_SECONDS * 1000

export function newSessionId(
  cryptoApi: Pick<Crypto, 'getRandomValues'> & { randomUUID?: () => string } = crypto,
): string {
  if (typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID()
  const bytes = cryptoApi.getRandomValues(new Uint8Array(16))
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function canContinueSession(
  current: Session | null,
  kind: Session['kind'],
  day: string,
  book: string | null,
  startedAt: number,
): current is Session {
  return (
    current !== null &&
    current.kind === kind &&
    current.day === day &&
    current.book === book &&
    current.ms < MAX_SESSION_MS &&
    startedAt - current.lastCountedAt <= SESSION_GAP_MS
  )
}

function startSession(id: string, kind: Session['kind'], day: string, book: string | null, startedAt: number): Session {
  return {
    id,
    kind,
    day,
    book,
    startedAt,
    lastCountedAt: startedAt,
    ms: 0,
    sent: 0,
    words: 0,
    wordMs: 0,
    sentWords: 0,
  }
}

export function createTracker(deps: TrackerDeps): Tracker {
  let account: string | null = null
  let reading = false
  let visible = true
  let listening = false
  let readerBook: string | null = null
  let playingBook: string | null = null
  let lastActivity = Number.NEGATIVE_INFINITY
  let lastTick: number | null = null
  let session: Session | null = null

  /** The session to add time to: the current one, or a new one where a reader would see a new sitting. */
  const sessionFor = (kind: Session['kind'], day: string, book: string | null, startedAt: number): Session => {
    if (canContinueSession(session, kind, day, book, startedAt)) return session
    session = startSession(deps.newId(), kind, day, book, startedAt)
    return session
  }

  /**
   * Sends the session when its whole seconds or its words grew. A clock set back after the session started could make
   * its start later than `at`, which the server refuses along with the whole batch, so the start is held to `at`.
   */
  const send = (sessionToSend: Session, at: number) => {
    const seconds = Math.floor(sessionToSend.ms / 1000)
    const { id, kind, day, book, words, wordMs } = sessionToSend
    if (seconds < 1 || (seconds <= sessionToSend.sent && words === sessionToSend.sentWords)) return
    sessionToSend.sent = seconds
    sessionToSend.sentWords = words
    const startedAt = Math.min(sessionToSend.startedAt, at)
    deps.add({ id, kind, day, seconds, at, book, startedAt, words, wordSeconds: Math.floor(wordMs / 1000) })
  }

  /** Adds the `ms` up to `at`, which may fill one session and start the next. */
  const count = (kind: Session['kind'], book: string | null, ms: number, at: number) => {
    const day = dayIn(new Date(at), deps.zone())
    let left = ms
    while (left > 0) {
      const daySession = sessionFor(kind, day, book, at - left)
      const step = Math.min(left, MAX_SESSION_MS - daySession.ms)
      daySession.ms += step
      daySession.lastCountedAt = at
      left -= step
      send(daySession, at)
    }
  }

  const tick = () => {
    const now = deps.now()
    const previous = lastTick
    lastTick = now
    if (account === null || previous === null || now <= previous) return
    if (listening) {
      count('listening', playingBook, Math.min(now - previous, MAX_LISTENING_STEP_MS), now)
      return
    }
    if (!reading || !visible) return
    const active = Math.min(now, lastActivity + IDLE_MS) - previous
    if (active > 0) count('reading', readerBook, Math.min(active, MAX_READING_STEP_MS), now)
  }

  return {
    setAccount: (name) => {
      if (name === account) return
      tick()
      account = name
      session = null
    },
    setReading: (onReaderPage) => {
      tick()
      reading = onReaderPage
    },
    setVisible: (next) => {
      tick()
      visible = next
    },
    setBook: (slug) => {
      tick()
      readerBook = bookOf(slug)
    },
    setListening: (playing, book) => {
      tick()
      listening = playing
      playingBook = bookOf(book)
    },
    addWords: (book, words, seconds) => {
      const current = session
      const slug = bookOf(book)
      if (account === null || slug === null || current?.kind !== 'reading' || current.book !== slug) return
      current.words = Math.min(current.words + words, MAX_SESSION_WORDS)
      current.wordMs = Math.min(current.wordMs + seconds * 1000, MAX_SESSION_MS)
      send(current, deps.now())
    },
    activity: () => {
      tick()
      lastActivity = deps.now()
    },
    tick,
  }
}
