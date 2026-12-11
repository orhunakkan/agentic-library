import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { hourlyUsd, resolveSpeechModel } from '~/shared/lib/speech-models'
import {
  type CloudVoice,
  type KeyVoicesState,
  primarySubtag,
  rankCloudVoices as rankCloud,
  type SpeechProvider,
} from '~/shared/read-aloud/cloud'
import { type FolioVoice, folioVoicesFor } from '~/shared/read-aloud/folio-voices'
import { CLOUD_VOICE_PREFIX, ENDPOINT_VOICE_PREFIX, OPENAI_VOICE_PREFIX, providerOf } from './cloud-speaker'
import { LOCAL_VOICE_PREFIX } from './local-speaker'
import { rememberedVoice } from './position-store'

export interface VoiceLike {
  name: string
  lang: string
  voiceURI: string
  localService: boolean
  default: boolean
  engine?: 'device' | 'cloud' | 'local'
  labels?: string | null
  /** A Folio voice's voice, which the voice menu names in the page's language. */
  gender?: 'female' | 'male' | null
}

export interface VoiceSource {
  getVoices: () => VoiceLike[]
  addEventListener: (type: 'voiceschanged', listener: () => void) => void
  removeEventListener: (type: 'voiceschanged', listener: () => void) => void
}

const VOICES_WAIT_MS = 2000

export function loadVoices(
  synth: VoiceSource,
  wait: (fn: () => void, ms: number) => unknown = (fn, ms) => setTimeout(fn, ms),
): Promise<VoiceLike[]> {
  const now = synth.getVoices()
  if (now.length > 0) return Promise.resolve(now)
  return new Promise((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      synth.removeEventListener('voiceschanged', finish)
      resolve(synth.getVoices())
    }
    synth.addEventListener('voiceschanged', finish)
    wait(finish, VOICES_WAIT_MS)
  })
}

function tagParts(tag: string): { base: string; region: string | null } {
  const [base = '', ...rest] = tag.replace(/_/g, '-').toLowerCase().split('-')
  return { base, region: rest.find((p) => /^[a-z]{2}$|^\d{3}$/.test(p)) ?? null }
}

const QUALITY = /\b(natural|neural|premium|enhanced|online)\b/i

export function rankVoices(
  voices: readonly VoiceLike[],
  lang: string,
  options: { privateBook: boolean; locale?: string },
): VoiceLike[] {
  const book = tagParts(lang)
  const reader = tagParts(options.locale ?? '')
  const region = book.region ?? (reader.base === book.base ? reader.region : null)
  const score = (voice: VoiceLike) => {
    const parts = tagParts(voice.lang)
    return [
      options.privateBook && !voice.localService ? 1 : 0,
      region && parts.region === region ? 0 : 1,
      QUALITY.test(voice.name) ? 0 : 1,
      /google/i.test(voice.name) ? 0 : 1,
      voice.default ? 0 : 1,
    ]
  }
  return voices
    .filter((v) => tagParts(v.lang).base === book.base)
    .map((voice, order) => ({ voice, order, score: score(voice) }))
    .sort((a, b) => {
      for (let i = 0; i < a.score.length; i++) {
        const d = (a.score[i] ?? 0) - (b.score[i] ?? 0)
        if (d !== 0) return d
      }
      return a.order - b.order
    })
    .map((r) => r.voice)
}

export function pickVoice(ranked: readonly VoiceLike[], remembered: string | undefined): VoiceLike | null {
  return ranked.find((v) => v.voiceURI === remembered) ?? ranked[0] ?? null
}

export function vendorOf(voice: Pick<VoiceLike, 'name' | 'voiceURI'>): 'Google' | 'Microsoft' | 'Apple' | null {
  const id = `${voice.name} ${voice.voiceURI}`
  if (/google/i.test(id)) return 'Google'
  if (/microsoft/i.test(id)) return 'Microsoft'
  if (/apple|siri/i.test(id)) return 'Apple'
  return null
}

/** For a device voice that isn't on the device: who its text goes to, by name where the voice says. */
export function onlineNote(voice: VoiceLike): MessageDescriptor | null {
  if (voice.localService) return null
  const vendor = vendorOf(voice)
  return vendor
    ? msg`Online: the text is sent to ${vendor} to be spoken`
    : msg`Online: the text is sent to its maker to be spoken`
}

/** The region of a voice's language tag, named in `locale`, or null when the tag names none. */
export function regionName(lang: string, locale = 'en'): string | null {
  const { region } = tagParts(lang)
  return region ? (new Intl.DisplayNames([locale], { type: 'region' }).of(region.toUpperCase()) ?? null) : null
}

/** The language of a tag, named in `locale`, or the tag itself where it names none. */
export function languageName(lang: string, locale = 'en'): string {
  const { base } = tagParts(lang)
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(base) ?? lang
  } catch {
    return lang
  }
}

export function voiceName(voice: Pick<VoiceLike, 'name'>): string {
  return voice.name.replace(/\s+-\s+[^-]+\([^)]*\)\s*$/, '').trim() || voice.name
}

export const isCloudVoice = (voice: Pick<VoiceLike, 'engine'> | null | undefined) => voice?.engine === 'cloud'

export const isLocalVoice = (voice: Pick<VoiceLike, 'engine'> | null | undefined) => voice?.engine === 'local'

export function folioVoiceLike(voice: FolioVoice): VoiceLike {
  return {
    name: voice.name,
    lang: voice.lang,
    voiceURI: `${LOCAL_VOICE_PREFIX}${voice.id}`,
    localService: true,
    default: false,
    engine: 'local',
    gender: voice.gender,
  }
}

export function rankLocalVoices(downloaded: readonly FolioVoice[], lang: string, locale?: string): VoiceLike[] {
  const ids = new Set(downloaded.map((v) => v.id))
  return folioVoicesFor(lang, locale)
    .filter((v) => ids.has(v.id))
    .map(folioVoiceLike)
}

export interface VoiceResolution {
  voice: VoiceLike | null
  device: VoiceLike[]
  folio: VoiceLike[]
  cloudChoice: string | null
}

/**
 * Picks the remembered device or Folio voice, else the best ranked one. A remembered online voice (ElevenLabs', OpenAI's
 * or the endpoint's) is reported as `cloudChoice`, for a caller that can wait for its list.
 */
export function resolveVoice(input: {
  voices: readonly VoiceLike[]
  downloaded: readonly FolioVoice[]
  lang: string
  privateBook: boolean
  locale?: string
  storage: Storage | null
}): VoiceResolution {
  const { lang, privateBook, locale } = input
  const device = rankVoices(input.voices, lang, { privateBook, locale })
  const folio = rankLocalVoices(input.downloaded, lang, locale)
  const remembered = rememberedVoice(input.storage, primarySubtag(lang), privateBook)
  const cloudChoice = remembered && providerOf(remembered) ? remembered : null
  return { voice: pickVoice([...folio, ...device], cloudChoice ? undefined : remembered), device, folio, cloudChoice }
}

const capitalised = (text: string) =>
  text.replace(/(^|[\s-])(\p{L})/gu, (_m, lead: string, c: string) => lead + c.toUpperCase())

export function rankCloudVoices(voices: readonly CloudVoice[], lang: string): VoiceLike[] {
  return rankCloud(voices, lang).map((cloudVoice) => ({
    name: cloudVoice.name,
    lang,
    voiceURI: `${CLOUD_VOICE_PREFIX}${cloudVoice.id}`,
    localService: false,
    default: false,
    engine: 'cloud',
    labels:
      [cloudVoice.accent && capitalised(cloudVoice.accent), cloudVoice.gender].filter(Boolean).join(' · ') || null,
  }))
}

/** Under an ElevenLabs voice: where its text goes, and about what an hour of it costs with `model`. */
export function cloudNote(model: string | null): MessageDescriptor {
  const cost = hourlyUsd(resolveSpeechModel(model))
  return msg`Online: sent to ElevenLabs on your key · about ${cost} an hour`
}

/**
 * The menu entries for the voices the reader's OpenAI key and own endpoint offer: OpenAI's first, then the endpoint's,
 * each online and labelled by who speaks it.
 */
export function keyVoiceLikes(state: KeyVoicesState, lang: string): VoiceLike[] {
  if (state.state !== 'ready') return []
  const like = (name: string, voiceURI: string, labels: string): VoiceLike => ({
    name,
    lang,
    voiceURI,
    localService: false,
    default: false,
    engine: 'cloud',
    labels,
  })
  const { openai, endpoint } = state
  return [
    ...(openai ?? []).map((id) => like(capitalised(id), `${OPENAI_VOICE_PREFIX}${id}`, 'OpenAI')),
    ...(endpoint ? endpoint.voices.map((id) => like(id, `${ENDPOINT_VOICE_PREFIX}${id}`, endpoint.host)) : []),
  ]
}

/** Each online voice's provider, as the player's subtitle names what speaks. */
const PROVIDER_VOICE: Record<SpeechProvider, MessageDescriptor> = {
  elevenlabs: msg`ElevenLabs`,
  openai: msg`OpenAI`,
  compatible: msg`Your endpoint`,
}

/** What speaks the voice, as the player's subtitle names it. */
export function engineName(voice: Pick<VoiceLike, 'voiceURI' | 'engine'> | null): MessageDescriptor {
  if (voice?.engine === 'local') return msg`Folio voice`
  const provider = voice?.engine === 'cloud' ? providerOf(voice.voiceURI)?.provider : undefined
  return provider ? PROVIDER_VOICE[provider] : msg`Device voice`
}
