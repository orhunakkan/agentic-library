import { positionKey } from '~/shared/content/position'
import type { SpeakErrorCode, SpeakRequest, SpeechFormat, SpeechProvider, SpokenWord } from '~/shared/read-aloud/cloud'
import {
  type AudioLike,
  browserFrames,
  browserUrls,
  createAudioSpeaker,
  END_SLACK_MS,
  type Frames,
  type ObjectUrls,
  START_WATCHDOG_MS,
  UrlCache,
} from './audio-speaker'
import {
  browserTimers,
  FAILED,
  type Speaker,
  type SpeakHandlers,
  type SpeakOptions,
  type SpeakProblem,
  type SpeakRef,
  type Timers,
} from './speaker'
import type { SpeakResult } from './speech-client'

export { END_SLACK_MS, START_WATCHDOG_MS }

export interface CloudSpeakerDeps {
  audio: AudioLike
  speak: (request: SpeakRequest, signal: AbortSignal) => Promise<SpeakResult>
  onWord: (span: { start: number; end: number } | null) => void
  urls?: ObjectUrls
  timers?: Timers
  frames?: Frames
}

export const CACHE_SIZE = 40
export const MAX_IN_FLIGHT = 2
export const BUSY_RETRY_MS = 1000
/** From this speed a sentence goes by too fast for one fetched ahead to be ready in time, so two are fetched. */
export const FAST_RATE = 2

export const CLOUD_VOICE_PREFIX = 'elevenlabs:'
export const OPENAI_VOICE_PREFIX = 'openai:'
export const ENDPOINT_VOICE_PREFIX = 'endpoint:'

const PREFIXES: readonly (readonly [string, SpeechProvider])[] = [
  [CLOUD_VOICE_PREFIX, 'elevenlabs'],
  [OPENAI_VOICE_PREFIX, 'openai'],
  [ENDPOINT_VOICE_PREFIX, 'compatible'],
]

/** Who speaks an online voice, and its name there, read from its URI's prefix; null for a voice no server speaks. */
export function providerOf(voiceURI: string): { provider: SpeechProvider; voice: string } | null {
  for (const [prefix, provider] of PREFIXES)
    if (voiceURI.startsWith(prefix) && voiceURI.length > prefix.length)
      return { provider, voice: voiceURI.slice(prefix.length) }
  return null
}

const refKey = (ref: SpeakRef) => {
  if ('intro' in ref) return `${ref.book}|${ref.chapter}|intro`
  return `${ref.book}|${ref.chapter}|${positionKey(ref.position)}:${ref.start}-${ref.end}`
}

const problemOf = (code: SpeakErrorCode, provider: SpeechProvider, retryAt?: Date): SpeakProblem => {
  if (code === 'not_found') return { kind: 'not-found' }
  if (code === 'invalid' || code === 'failed') return FAILED
  return retryAt ? { kind: 'cloud', code, provider, retryAt } : { kind: 'cloud', code, provider }
}

interface Entry {
  result: Promise<SpeakResult>
  controller: AbortController | null
  url: string | null
}

/** Tracks the active spoken word during playback using animation frames. */
function createWordTracker(
  audio: AudioLike,
  frames: Frames,
  isCurrent: () => boolean,
  onWord: (span: { start: number; end: number } | null) => void,
) {
  let list: SpokenWord[] = []
  let frame: unknown = null
  let activeWord: SpokenWord | null = null

  const tick = () => {
    if (!isCurrent()) return
    const elapsedMs = audio.currentTime * 1000
    const match = list.findLast((word) => word.t0 <= elapsedMs) ?? null
    const said = match && elapsedMs < match.t1 + 250 ? match : null
    if (said !== activeWord) {
      activeWord = said
      onWord(said && { start: said.start, end: said.end })
    }
    frame = frames.request(tick)
  }

  return {
    setWords: (words: SpokenWord[]) => {
      list = words
    },
    start: () => {
      if (list.length) tick()
    },
    clear: () => {
      if (frame !== null) frames.cancel(frame)
      if (activeWord) onWord(null)
    },
  }
}

export function createCloudSpeaker(deps: CloudSpeakerDeps): Speaker {
  const { audio } = deps
  const urls = deps.urls ?? browserUrls
  const timers = deps.timers ?? browserTimers
  const frames = deps.frames ?? browserFrames
  const element = createAudioSpeaker(audio, timers)
  const cache = new UrlCache<Entry>(CACHE_SIZE, (entry) => {
    entry.controller?.abort()
    if (entry.url) urls.revoke(entry.url)
  })
  let format: SpeechFormat = 'low'

  const inFlight = () => cache.values().filter((entry) => entry.controller !== null)

  const fetchEntry = (key: string, request: SpeakRequest): Entry => {
    const controller = new AbortController()
    const entry: Entry = { result: Promise.resolve({ ok: false, problem: 'failed' }), controller, url: null }
    entry.result = (async () => {
      let result = await deps.speak(request, controller.signal)
      if (!result.ok && result.problem === 'busy' && !controller.signal.aborted) {
        await new Promise((resolve) => timers.setTimeout(() => resolve(null), BUSY_RETRY_MS))
        if (!controller.signal.aborted) result = await deps.speak(request, controller.signal)
      }
      entry.controller = null
      if (result.ok) {
        /** Only ElevenLabs is asked for a rate; OpenAI and endpoints always answer at the standard one. */
        if (result.format === 'standard' && request.provider === undefined) format = 'standard'
        if (cache.peek(key) === entry) entry.url = urls.create(result.audio)
      } else if (cache.peek(key) === entry) cache.delete(key)
      return result
    })()
    cache.set(key, entry)
    return entry
  }

  const entryFor = (
    ref: SpeakRef,
    voiceURI: string,
    model: string,
    { evictIfBusy }: { evictIfBusy: boolean },
  ): Entry | null => {
    const spoken = providerOf(voiceURI)
    if (!spoken) return null
    /** The model is ElevenLabs' own; OpenAI and endpoints aren't asked for it, so their recordings don't depend on it. */
    const key = `${voiceURI}|${spoken.provider === 'elevenlabs' ? model : ''}|${refKey(ref)}`
    const found = cache.get(key)
    if (found) return found
    const busy = inFlight()
    if (busy.length >= MAX_IN_FLIGHT) {
      if (!evictIfBusy) return null
      const [oldest] = busy
      oldest?.controller?.abort()
      if (oldest) cache.deleteValue(oldest)
    }
    const { provider, voice } = spoken
    /** ElevenLabs goes without a provider, as the previous release's server takes no other field. */
    return fetchEntry(key, { ...ref, voice, ...(provider === 'elevenlabs' ? {} : { provider }), format })
  }

  const speak = (_text: string, options: SpeakOptions, handlers: SpeakHandlers) => {
    element.stop()
    const { ref } = options
    const model = options.model ?? ''
    const voiceURI = options.voice?.voiceURI ?? ''
    const provider = providerOf(voiceURI)?.provider
    if (!ref || !provider) {
      handlers.onError(FAILED)
      return
    }
    const words = createWordTracker(audio, frames, () => element.isCurrent(turn), deps.onWord)
    const turn = element.begin(handlers, options.rate, {
      onPlaying: words.start,
      onClear: words.clear,
    })
    const entry = entryFor(ref, voiceURI, model, { evictIfBusy: true }) as Entry
    void entry.result.then((result) => {
      if (!element.isCurrent(turn)) return
      if (!result.ok || !entry.url) {
        element.fail(turn, result.ok ? FAILED : problemOf(result.problem, provider, result.retryAt))
        return
      }
      const upcoming = options.ahead.slice(0, options.rate >= FAST_RATE ? 2 : 1)
      for (const { ref: next } of upcoming) if (next) entryFor(next, voiceURI, model, { evictIfBusy: false })
      words.setWords(result.words)
      element.play(turn, entry.url)
    })
  }

  return {
    speak,
    stop: element.stop,
    prime: element.prime,
    close: () => {
      element.stop()
      cache.clear()
      format = 'low'
      element.release()
    },
  }
}
