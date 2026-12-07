import { timeOfDay } from '~/client/lib/format'
import type { SpeechProvider } from '~/shared/read-aloud/cloud'
import { aboutMegabytes, megabytes } from '~/shared/read-aloud/folio-voices'
import type { Problem } from './controller'
import type { CloudProblemCode, LocalProblemCode } from './speaker'

type CloudText = Record<Exclude<CloudProblemCode, 'rate'>, string>

const ELEVENLABS_TEXT: CloudText = {
  key_rejected: 'ElevenLabs rejected your key. Check it on the API keys page.',
  no_credits: 'Your ElevenLabs account is out of credits.',
  permission: 'Your ElevenLabs key isn’t allowed to make speech. Allow it Text to Speech in ElevenLabs.',
  voice_gone: 'This ElevenLabs voice is no longer available. Pick another voice.',
  busy: 'ElevenLabs is busy. Press play to try again.',
  no_key: 'Your ElevenLabs key was removed. Add it again on the API keys page.',
  signed_out: 'Sign in again to use your ElevenLabs voice.',
  unreachable: 'Folio couldn’t reach the voice’s server. Press play to try again.',
}

const OPENAI_TEXT: CloudText = {
  key_rejected: 'OpenAI rejected your key. Check it on the API keys page.',
  no_credits: 'Your OpenAI account is out of credits.',
  permission: 'OpenAI rejected your key. Check it on the API keys page.',
  voice_gone: 'This OpenAI voice is no longer available. Pick another voice.',
  busy: 'OpenAI is busy. Press play to try again.',
  no_key: 'Your OpenAI key was removed. Add it again on the API keys page.',
  signed_out: 'Sign in again to use your OpenAI voice.',
  unreachable: 'Folio couldn’t reach OpenAI. Press play to try again.',
}

const ENDPOINT_TEXT: CloudText = {
  key_rejected: 'Your endpoint rejected its key. Check it on the API keys page.',
  no_credits: 'Your endpoint’s account is out of credits.',
  permission: 'Your endpoint rejected its key. Check it on the API keys page.',
  voice_gone: 'Your endpoint no longer has this voice. Pick another voice.',
  busy: 'Your endpoint is busy. Press play to try again.',
  no_key: 'Your endpoint has no speech model now. Add one on the API keys page.',
  signed_out: 'Sign in again to use your endpoint’s voice.',
  unreachable: 'Folio couldn’t reach your endpoint. Check that it’s running and that this server can reach it.',
}

const CLOUD_TEXT: Record<SpeechProvider, CloudText> = {
  elevenlabs: ELEVENLABS_TEXT,
  openai: OPENAI_TEXT,
  compatible: ENDPOINT_TEXT,
}

/** The hourly limit counts every online voice; ElevenLabs keeps its own words, from before there were others. */
function rateText(provider: SpeechProvider, retryAt: number | undefined, timeZone?: string): string {
  const used =
    provider === 'elevenlabs'
      ? 'You’ve used ElevenLabs for a lot of reading this hour.'
      : 'You’ve read a lot aloud with online voices this hour.'
  return retryAt === undefined ? `${used} Try again later.` : `${used} Try again at ${timeOfDay(retryAt, timeZone)}.`
}

const LOCAL_TEXT: Record<LocalProblemCode, string> = {
  local_missing: 'The Folio voice is no longer on this device. Download it again from Voice.',
  local_failed: 'The Folio voice couldn’t start on this device.',
}

export function problemMessage(problem: Problem, timeZone?: string): string {
  switch (problem.kind) {
    case 'no-voice':
      return `This device has no ${problem.language} voice. You can add one in your system’s speech settings.`
    case 'unavailable':
      return 'This book isn’t available.'
    case 'load-failed':
      return 'Couldn’t load the next part of the book.'
    case 'voice-failed':
      return 'The voice stopped working. Try another voice.'
    case 'end-of-book':
      return 'End of the book'
    case 'blocked':
      return 'Press play to start.'
    case 'local':
      return LOCAL_TEXT[problem.code]
    case 'cloud':
      if (problem.code !== 'rate') return CLOUD_TEXT[problem.provider][problem.code]
      return rateText(problem.provider, problem.retryAt, timeZone)
  }
}

/**
 * The API keys page's section that can fix the problem: the provider's own for a key it rejected or that is gone, and
 * the endpoint's also when Folio couldn't reach it, since its address is set there.
 */
export function keysSection(problem: Problem | null): SpeechProvider | null {
  if (problem?.kind !== 'cloud') return null
  const { code, provider } = problem
  if (code === 'key_rejected' || code === 'no_key') return provider
  return provider === 'compatible' && code === 'unreachable' ? provider : null
}

export function offersDeviceVoice(problem: Problem | null): boolean {
  if (problem?.kind === 'local') return true
  return problem?.kind === 'cloud' && problem.code !== 'busy'
}

export function timeLeft(minutes: number): string {
  return minutes <= 0 ? 'Less than a minute left in this chapter' : `About ${minutes} min left in this chapter`
}

export const offerText = (bytes: number) => ({
  title: 'Try the Folio voice',
  body: `A natural voice that sounds the same on every device and works offline. ${aboutMegabytes(bytes)}, downloaded once.`,
})

export const DOWNLOADING_LABEL = 'Downloading the Folio voice'

export const downloadingText = (percent: number, short = false) =>
  `${short ? 'Downloading' : DOWNLOADING_LABEL}… ${percent}%`

export function localVoiceDetail(
  voice: { state: 'absent' | 'downloading' | 'ready'; percent: number; bytes: number; labels: string | null },
  online: boolean,
): string {
  if (voice.state === 'ready') return [voice.labels, 'On this device'].filter(Boolean).join(' · ')
  if (voice.state === 'downloading') return downloadingText(voice.percent, true)
  return online ? `Download · ${aboutMegabytes(voice.bytes)}` : 'Connect to the internet to download it.'
}

/** Under the speeds while a device voice reads: Folio can't tell which voices a system caps, so it says so. */
export const DEVICE_SPEED_NOTE = 'Some device voices can’t go faster than 2×.'

export const LOCAL_NOTE = 'Plays on this device. The book’s text isn’t sent anywhere.'

export const SLOW_NOTE =
  'This device makes the Folio voice more slowly than it reads, so there may be pauses. A device voice may sound smoother.'

export const removeLabel = (bytes: number) => `Remove Folio voices from this device (${megabytes(bytes)})`

export type DownloadNotice = { kind: 'ready' } | { kind: 'failed' } | { kind: 'no_room'; bytes: number }

export function noticeMessage(notice: DownloadNotice): string {
  switch (notice.kind) {
    case 'ready':
      return 'The Folio voice is ready.'
    case 'failed':
      return 'Couldn’t download the Folio voice. Check your connection and try again.'
    case 'no_room':
      return `There isn’t room on this device for the Folio voice (${megabytes(notice.bytes)}).`
  }
}
