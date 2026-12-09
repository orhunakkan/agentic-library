import type { PagePosition } from '../content/position.ts'

/** An ElevenLabs voice id. */
export const VOICE_ID = /^[A-Za-z0-9]{1,64}$/

/** A voice on the reader's own endpoint, wide enough for Kokoro's mixes such as `af_bella(2)+af_sky(1)`. */
export const ENDPOINT_VOICE = /^[A-Za-z0-9_.+()-]{1,100}$/

/** Who makes the speech: ElevenLabs, OpenAI on the reader's key, or the reader's own OpenAI-compatible endpoint. */
export type SpeechProvider = 'elevenlabs' | 'openai' | 'compatible'

export const SPEECH_PROVIDERS: readonly SpeechProvider[] = ['elevenlabs', 'openai', 'compatible']

/** Each provider as the player names what speaks a voice, and as the server's log names who refused a sentence. */
export const SPEECH_PROVIDER_NAMES: Record<SpeechProvider, string> = {
  elevenlabs: 'ElevenLabs',
  openai: 'OpenAI',
  compatible: 'Your endpoint',
}

export type SpeechFormat = 'low' | 'standard'

interface SpeakCommon {
  book: string
  chapter: number
  voice: string
  /** Absent means ElevenLabs, as a tab still open on an earlier release asks. */
  provider?: SpeechProvider
  format?: SpeechFormat
}

export interface SpeakSpan extends SpeakCommon {
  position: PagePosition
  start: number
  end: number
}

export interface SpeakIntro extends SpeakCommon {
  intro: true
}

export type SpeakRequest = SpeakSpan | SpeakIntro

export interface SpokenWord {
  start: number
  end: number
  t0: number
  t1: number
}

export const SPEAK_ERROR_CODES = [
  'invalid',
  'not_found',
  'signed_out',
  'no_key',
  'key_rejected',
  'no_credits',
  'permission',
  'voice_gone',
  'busy',
  'rate',
  'unreachable',
  'failed',
] as const

export type SpeakErrorCode = (typeof SPEAK_ERROR_CODES)[number]

export interface CloudVoice {
  id: string
  name: string
  accent: string | null
  gender: string | null
  languages: string[]
}

export type SpeechVoicesState =
  | { state: 'signed_out' | 'no_key' | 'not_found' | 'permission' | 'key_rejected' | 'unavailable' }
  | { state: 'ready'; voices: CloudVoice[]; model: string }

/** The voices the reader's OpenAI key and own endpoint offer. Folio knows both lists without calling out. */
export type KeyVoicesState =
  | { state: 'signed_out' | 'not_found' | 'unavailable' }
  | {
      state: 'ready'
      /** OPENAI_VOICES when the reader has an OpenAI key, else null. */
      openai: string[] | null
      /** The endpoint's voices when it has a speech model, else null. */
      endpoint: { host: string; voices: string[] } | null
    }

export const primarySubtag = (tag: string) => tag.replace(/_/g, '-').split('-')[0]?.toLowerCase() ?? ''

export function rankCloudVoices(voices: readonly CloudVoice[], lang: string): CloudVoice[] {
  const base = primarySubtag(lang)
  const verified = (v: CloudVoice) => (v.languages.includes(base) ? 0 : 1)
  return [...voices].sort((a, b) => verified(a) - verified(b) || a.name.localeCompare(b.name, 'en'))
}
