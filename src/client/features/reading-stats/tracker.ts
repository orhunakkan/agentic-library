import { isBookSlug } from '~/shared/content/book-slug'
import {
  IDLE_MS,
  MAX_LISTENING_STEP_MS,
  MAX_READING_STEP_MS,
  MAX_SESSION_SECONDS,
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
}

/** The server refuses a batch over one bad slug, so anything that isn't a book's slug is sent as no book. */
const bookOf = (slug: string | null): string | null => (isBookSlug(slug) ? slug : null)

const MAX_SESSION_MS = MAX_SESSION_SECONDS * 1000

export function newSessionId(c: Pick<Crypto, 'getRandomValues'> & { randomUUID?: () => string } = crypto): string {
  if (typeof c.randomUUID === 'function') return c.randomUUID()
  const b = c.getRandomValues(new Uint8Array(16))
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80
  const hex = [...b].map((n) => n.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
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
    const current = session
    const same =
      current !== null &&
      current.kind === kind &&
      current.day === day &&
      current.book === book &&
      current.ms < MAX_SESSION_MS &&
      startedAt - current.lastCountedAt <= SESSION_GAP_MS
    if (same) return current
    const started: Session = { id: deps.newId(), kind, day, book, startedAt, lastCountedAt: startedAt, ms: 0, sent: 0 }
    session = started
    return started
  }

  const send = (sessionToSend: Session, at: number) => {
    const seconds = Math.floor(sessionToSend.ms / 1000)
    if (seconds < 1 || seconds <= sessionToSend.sent) return
    sessionToSend.sent = seconds
    const { id, kind, day, book, startedAt } = sessionToSend
    deps.add({ id, kind, day, seconds, at, book, startedAt })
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
    activity: () => {
      tick()
      lastActivity = deps.now()
    },
    tick,
  }
}
