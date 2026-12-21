import { playedSpeed } from '~/client/features/player/speed'
import type { SpeakErrorCode, SpeakIntro, SpeakSpan, SpeechProvider } from '~/shared/read-aloud/cloud'
import type { VoiceLike } from './voices'

export interface UtteranceLike {
  text: string
  lang: string
  rate: number
  voice: SpeechSynthesisVoice | null
  onstart: ((event: unknown) => void) | null
  onend: ((event: unknown) => void) | null
  onerror: ((event: { error?: string }) => void) | null
}

export interface SynthLike {
  speak: (utterance: never) => void
  cancel: () => void
}

export interface Timers {
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (id: unknown) => void
}

/** Where an utterance is in a book: a span of a page, or a chapter's intro. A cloud voice is asked for it by this. */
export type SpeakRef = Omit<SpeakSpan, 'voice' | 'format'> | Omit<SpeakIntro, 'voice' | 'format'>

/** Something read aloud will say: its text, where it is in the book, or both. */
export type Utterance = { text: string; ref?: SpeakRef } | { ref: SpeakRef }

export interface SpeakOptions {
  lang: string
  rate: number
  voice: SpeechSynthesisVoice | null
  /** Where in the book the text being spoken is, when it is in one. */
  ref?: SpeakRef
  /** The cloud model to speak with, or null when the reader has none yet. */
  model?: string | null
  /** What read aloud will say next, nearest first, so a speaker can make it ahead. */
  ahead: Utterance[]
}

export type CloudProblemCode = Exclude<SpeakErrorCode, 'invalid' | 'not_found' | 'failed'>

export type LocalProblemCode = 'local_missing' | 'local_failed'

/**
 * Why a speaker couldn't say an utterance. `failed` is a passing error, worth trying the next one.
 * `blocked` is the browser refusing to play until the reader presses, whichever voice was speaking. `hidden` is a device
 * voice cut off because the page isn't showing: Chrome on Android ends it when the screen locks or another app opens, and
 * starts no other until the page is back.
 */
export type SpeakProblem =
  | { kind: 'cloud'; code: CloudProblemCode; provider: SpeechProvider; retryAt?: Date }
  | { kind: 'local'; code: LocalProblemCode }
  | { kind: 'blocked' }
  | { kind: 'hidden' }
  | { kind: 'not-found' }
  | { kind: 'failed' }

export const FAILED: SpeakProblem = { kind: 'failed' }

export interface SpeakHandlers {
  onStart?: () => void
  onEnd: () => void
  onError: (problem: SpeakProblem) => void
}

export interface Speaker {
  speak: (text: string, options: SpeakOptions, handlers: SpeakHandlers) => void
  stop: () => void
  /** Readies playback inside the reader's press, so a later utterance may play. Safe to call on every speaker. */
  prime: () => void
  /** Stops and lets go of everything the speaker holds. */
  close: () => void
}

/** The speakers a caller has, one per kind of voice. The device speaker is always there. */
export interface VoiceSpeakers {
  device: Speaker
  cloud?: Speaker
  folio?: Speaker
}

export interface SpeakerChoice {
  /** Every speaker the caller has, for stopping or priming them all. */
  all: readonly Speaker[]
  /** The speaker that says a voice: its own kind's when the caller has one, else the device speaker. */
  speakerFor: (voice: Pick<VoiceLike, 'engine'> | null) => Speaker
}

export function speakersFor({ device, cloud, folio }: VoiceSpeakers): SpeakerChoice {
  const all = [device, cloud, folio].filter((s): s is Speaker => s !== undefined)
  const speakerFor = (voice: Pick<VoiceLike, 'engine'> | null): Speaker => {
    /** Not isCloudVoice/isLocalVoice: voices.ts imports the cloud and Folio speakers, which import this module. */
    if (voice?.engine === 'cloud') return cloud ?? device
    if (voice?.engine === 'local') return folio ?? device
    return device
  }
  return { all, speakerFor }
}

/**
 * How long a device voice may take to say `text` before read aloud gives up on it: 8 characters a second at `rate`,
 * plus 5 seconds. Above 2× it waits as long as at 2×, because some systems' voices go no faster than that, and Folio
 * can't tell which.
 */
export const watchdogMs = (text: string, rate: number) => Math.round((text.length / (8 * Math.min(rate, 2)) + 5) * 1000)

export const browserTimers: Timers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
}

const pageHidden = () => typeof document !== 'undefined' && document.hidden

export function createSpeaker(
  synth: SynthLike,
  makeUtterance: (text: string) => UtteranceLike,
  timers: Timers = browserTimers,
  isHidden: () => boolean = pageHidden,
): Speaker {
  let current: { utterance: UtteranceLike; watchdog: unknown } | null = null

  const problemNow = (): SpeakProblem => (isHidden() ? { kind: 'hidden' } : FAILED)

  const finish = (utterance: UtteranceLike): boolean => {
    if (current?.utterance !== utterance) return false
    timers.clearTimeout(current.watchdog)
    current = null
    return true
  }

  const stop = () => {
    if (current) {
      timers.clearTimeout(current.watchdog)
      current = null
    }
    synth.cancel()
  }

  const speak = (text: string, options: SpeakOptions, handlers: SpeakHandlers) => {
    stop()
    const utterance = makeUtterance(text)
    utterance.lang = options.lang
    utterance.rate = playedSpeed(options.rate, 'device')
    utterance.voice = options.voice
    utterance.onstart = () => {
      if (current?.utterance === utterance) handlers.onStart?.()
    }
    utterance.onend = () => {
      if (finish(utterance)) handlers.onEnd()
    }
    utterance.onerror = () => {
      if (finish(utterance)) handlers.onError(problemNow())
    }
    const watchdog = timers.setTimeout(
      () => {
        if (!finish(utterance)) return
        synth.cancel()
        handlers.onError(problemNow())
      },
      watchdogMs(text, options.rate),
    )
    current = { utterance, watchdog }
    synth.speak(utterance as never)
  }

  return { speak, stop, prime: () => {}, close: () => {} }
}
