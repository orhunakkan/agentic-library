import type { AudioLike } from '~/client/features/read-aloud/audio-speaker'
import { browserTimers, type Timers } from '~/client/features/read-aloud/speaker'
import type { OutboxItem } from '~/client/features/sync/outbox'
import type { PlayerBook, PlayerEpisode } from '~/shared/content/book-page'
import { hasPrivateSlugPrefix } from '~/shared/content/book-slug'
import type { Arbiter } from './arbitration'
import { elementTime, endsInsideFile, isWindowed, needsSeek, reachedEnd, timeInEpisode } from './episode-window'
import { finishEpisode, readEpisode, readSpeed, writeEpisode, writeSpeed } from './position-store'
import { neighbours } from './queue'
import { isSpeed } from './speed'

export interface MediaLike extends AudioLike {
  currentTime: number
  volume: number
  readonly paused: boolean
  getAttribute: (name: 'src') => string | null
  addEventListener: (
    type: 'playing' | 'ended' | 'error' | 'play' | 'pause' | 'timeupdate' | 'loadedmetadata',
    listener: () => void,
  ) => void
}

export interface TransportState {
  book: PlayerBook | null
  episodes: PlayerEpisode[]
  current: PlayerEpisode | null
  playing: boolean
  positionMs: number
  durationMs: number
  speed: number
  hasPrev: boolean
  hasNext: boolean
}

export interface TransportDeps {
  audio: MediaLike
  storage: Storage | null
  now?: () => number
  timers?: Timers
  queue: (item: OutboxItem) => void
  onBookFinished: (book: PlayerBook) => void
  arbiter: Pick<Arbiter, 'beforeAudiobook' | 'playing' | 'partEnded' | 'closed'>
  onState: (state: TransportState) => void
  /**
   * Where the element plays an episode's file from: a downloaded file's object URL, or the address itself. It answers
   * at once, so `play()` stays inside the tap that started it, as iOS requires. Places, bookmarks and the lock screen
   * go on using the episode's own address.
   */
  sourceOf?: (url: string) => string
}

export interface Transport {
  play: (book: PlayerBook, episodes: PlayerEpisode[], episodeId: string) => void
  playAt: (book: PlayerBook, episodes: PlayerEpisode[], episodeId: string, ms: number) => void
  toggle: () => void
  resume: () => void
  pause: () => void
  seek: (ms: number) => void
  skip: (deltaMs: number) => void
  seekFile: (ms: number) => void
  prev: () => void
  next: () => void
  /** Plays at `speed` and remembers it; a speed the player doesn't offer is ignored. */
  setSpeed: (speed: number) => void
  fadeOut: () => void
  close: () => void
  loaded: () => boolean
  state: () => TransportState
  dispose: () => void
}

export const FADE_MS = 10_000
const FADE_STEP_MS = 250
const SAVE_EVERY_MS = 5000

function resumeAt(episode: PlayerEpisode, saved: number | null, startMs?: number): number | null {
  if (startMs !== undefined) return Math.max(0, Math.min(startMs, episode.durationMs))
  return saved && saved < episode.durationMs - 10_000 ? saved : null
}

const legacyUrl = (book: PlayerBook, episode: PlayerEpisode) =>
  hasPrivateSlugPrefix(book.slug) ? undefined : episode.audioUrl

export const IDLE_TRANSPORT: TransportState = {
  book: null,
  episodes: [],
  current: null,
  playing: false,
  positionMs: 0,
  durationMs: 0,
  speed: 1,
  hasPrev: false,
  hasNext: false,
}

function createFader(audio: Pick<MediaLike, 'volume' | 'pause'>, timers: Timers, now: () => number) {
  let fade: { timer: unknown; volume: number } | null = null

  const stop = () => {
    if (!fade) return
    timers.clearTimeout(fade.timer)
    audio.volume = fade.volume
    fade = null
  }

  const start = () => {
    stop()
    const volume = audio.volume
    const startedAt = now()
    const step = () => {
      const fadeProgress = (now() - startedAt) / FADE_MS
      if (fadeProgress >= 1) {
        audio.pause()
        stop()
        return
      }
      audio.volume = volume * (1 - fadeProgress)
      if (fade) fade.timer = timers.setTimeout(step, FADE_STEP_MS)
    }
    fade = { volume, timer: timers.setTimeout(step, FADE_STEP_MS) }
  }

  return { start, stop }
}

function createProgressSaver(storage: Storage | null, now: () => number, queue: (item: OutboxItem) => void) {
  return {
    save: (book: PlayerBook, episode: PlayerEpisode, ms: number) => {
      const at = now()
      writeEpisode(storage, book.slug, episode.id, ms, at, legacyUrl(book, episode))
      queue({ book: book.slug, kind: 'episode', episode: episode.id, positionMs: Math.max(0, Math.round(ms)), at })
    },
    finish: (book: PlayerBook, episode: PlayerEpisode) => {
      const at = now()
      finishEpisode(storage, book.slug, episode.id, at, legacyUrl(book, episode))
      queue({ book: book.slug, kind: 'episode', episode: episode.id, positionMs: null, at })
    },
  }
}

export function createTransport(deps: TransportDeps): Transport {
  const { audio, storage } = deps
  const sourceOf = deps.sourceOf ?? ((url: string) => url)
  const now = deps.now ?? Date.now
  const timers = deps.timers ?? browserTimers
  const progress = createProgressSaver(storage, now, deps.queue)
  let transportState: Omit<TransportState, 'hasPrev' | 'hasNext'> = {
    ...IDLE_TRANSPORT,
    speed: readSpeed(storage) ?? 1,
  }
  let lastSaved = 0
  let ended: string | null = null
  const fader = createFader(audio, timers, now)
  let disposed = false

  const state = (): TransportState => {
    const { prev, next } = transportState.current
      ? neighbours(transportState.episodes, transportState.current.id)
      : { prev: undefined, next: undefined }
    return { ...transportState, hasPrev: prev !== undefined, hasNext: next !== undefined }
  }
  const set = (patch: Partial<typeof transportState>) => {
    transportState = { ...transportState, ...patch }
    deps.onState(state())
  }
  const finished = () => transportState.current !== null && ended === transportState.current.id
  const isCurrentEpisode = (book: PlayerBook, episodeId: string) =>
    transportState.current?.id === episodeId && transportState.book?.slug === book.slug
  const windowOf = (current: PlayerEpisode) => ({
    ...current,
    durationMs: transportState.durationMs || current.durationMs,
  })

  const saveHere = () => {
    if (transportState.book && transportState.current && !finished()) {
      progress.save(
        transportState.book,
        transportState.current,
        timeInEpisode(audio.currentTime * 1000, transportState.current),
      )
    }
  }

  const load = (
    book: PlayerBook,
    episodes: PlayerEpisode[],
    episode: PlayerEpisode,
    { autoplay = true, startMs }: { autoplay?: boolean; startMs?: number } = {},
  ) => {
    deps.arbiter.beforeAudiobook()
    fader.stop()
    const saved = readEpisode(storage, book.slug, episode.id, legacyUrl(book, episode)).ms
    const resume = resumeAt(episode, saved, startMs) ?? 0
    const previous = transportState.current
    const source = sourceOf(episode.audioUrl)
    const sameFile = previous?.audioUrl === episode.audioUrl && audio.getAttribute('src') === source
    ended = null
    set({ book, episodes, current: episode, positionMs: resume, durationMs: episode.durationMs })
    if (!sameFile) {
      audio.src = source
      const start = elementTime(resume, episode)
      if (start) audio.currentTime = start / 1000
    } else if (needsSeek(audio.currentTime * 1000, previous, episode, resume)) {
      audio.currentTime = elementTime(resume, episode) / 1000
    }
    audio.playbackRate = transportState.speed
    if (autoplay) audio.play().catch(refused)
    else if (sameFile) audio.pause()
  }

  const refused = () => {
    set({ playing: false })
    if (audio.paused) deps.arbiter.playing('audiobook', false)
  }

  const toggle = () => {
    if (!transportState.current) return
    fader.stop()
    if (audio.paused) void audio.play().catch(() => {})
    else audio.pause()
  }

  const seek = (ms: number) => {
    if (!transportState.current) return
    const episodeWindow = windowOf(transportState.current)
    const at = elementTime(ms, episodeWindow)
    ended = null
    audio.currentTime = at / 1000
    set({ positionMs: timeInEpisode(at, episodeWindow) })
  }

  const step = (direction: 'prev' | 'next', options?: { autoplay?: boolean }) => {
    if (!transportState.book || !transportState.current) return
    const target = neighbours(transportState.episodes, transportState.current.id)[direction]
    if (target) load(transportState.book, transportState.episodes, target, options)
    else if (direction === 'prev') seek(0)
  }

  const episodeEnded = () => {
    const { book, current } = transportState
    if (!book || !current || finished()) return
    ended = current.id
    if (transportState.episodes.at(-1)?.id === current.id) deps.onBookFinished(book)
    const stop = deps.arbiter.partEnded() === 'stop'
    if (stop) audio.pause()
    progress.finish(book, current)
    step('next', { autoplay: !stop })
  }

  const close = () => {
    fader.stop()
    const wasLoaded = transportState.current !== null
    if (wasLoaded) {
      saveHere()
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
    set({ book: null, episodes: [], current: null, playing: false, positionMs: 0 })
    if (wasLoaded) deps.arbiter.closed()
  }

  const bindAudioEvents = () => {
    const listen = (type: Parameters<MediaLike['addEventListener']>[0], listener: () => void) =>
      audio.addEventListener(type, () => {
        if (!disposed) listener()
      })
    listen('play', () => {
      set({ playing: true })
      deps.arbiter.playing('audiobook', true)
    })
    listen('pause', () => {
      saveHere()
      set({ playing: false })
      deps.arbiter.playing('audiobook', false)
    })
    listen('timeupdate', () => {
      const { book, current } = transportState
      if (!current) return
      const elementMs = audio.currentTime * 1000
      const ms = timeInEpisode(elementMs, current)
      set({ positionMs: ms })
      if (book && !finished() && Math.abs(ms - lastSaved) > SAVE_EVERY_MS) {
        lastSaved = ms
        progress.save(book, current, ms)
      }
      if (endsInsideFile(transportState.episodes, current) && reachedEnd(elementMs, current)) episodeEnded()
    })
    listen('loadedmetadata', () => {
      const ms = audio.duration * 1000
      if (transportState.current && isWindowed(transportState.episodes, transportState.current)) return
      if (Number.isFinite(ms) && ms > 0) set({ durationMs: ms })
    })
    listen('ended', episodeEnded)
  }

  bindAudioEvents()

  return {
    play: (book, episodes, episodeId) => {
      if (isCurrentEpisode(book, episodeId)) return toggle()
      const episode = episodes.find((e) => e.id === episodeId)
      if (episode) load(book, episodes, episode)
    },
    playAt: (book, episodes, episodeId, ms) => {
      const episode = episodes.find((item) => item.id === episodeId)
      if (!episode) return
      if (!isCurrentEpisode(book, episodeId)) return load(book, episodes, episode, { startMs: ms })
      fader.stop()
      seek(ms)
      void audio.play().catch(() => {})
    },
    toggle,
    resume: () => {
      if (transportState.current) void audio.play().catch(() => {})
    },
    pause: () => audio.pause(),
    seek,
    skip: (delta) => seek(transportState.positionMs + delta),
    seekFile: (ms) => {
      if (transportState.current) seek(timeInEpisode(ms, windowOf(transportState.current)))
    },
    prev: () => step('prev'),
    next: () => step('next'),
    setSpeed: (speed) => {
      if (!isSpeed(speed)) return
      audio.playbackRate = speed
      writeSpeed(storage, speed)
      set({ speed })
    },
    fadeOut: fader.start,
    close,
    loaded: () => transportState.current !== null,
    state,
    dispose: () => {
      disposed = true
      fader.stop()
    },
  }
}
