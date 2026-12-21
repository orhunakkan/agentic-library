import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { intlLocale } from '~/shared/i18n/intl-locale'
import type { SpeechProvider } from '~/shared/read-aloud/cloud'
import type { Problem } from './controller'
import type { CloudProblemCode, LocalProblemCode } from './speaker'
import { languageName } from './voices'

type CloudText = Record<Exclude<CloudProblemCode, 'rate'>, MessageDescriptor>

const ELEVENLABS_TEXT: CloudText = {
  key_rejected: msg`ElevenLabs rejected your key. Check it on the API keys page.`,
  no_credits: msg`Your ElevenLabs account is out of credits.`,
  permission: msg`Your ElevenLabs key isn’t allowed to make speech. Allow it Text to Speech in ElevenLabs.`,
  voice_gone: msg`This ElevenLabs voice is no longer available. Pick another voice.`,
  busy: msg`ElevenLabs is busy. Press play to try again.`,
  no_key: msg`Your ElevenLabs key was removed. Add it again on the API keys page.`,
  signed_out: msg`Sign in again to use your ElevenLabs voice.`,
  unreachable: msg`Folio couldn’t reach the voice’s server. Press play to try again.`,
}

const OPENAI_TEXT: CloudText = {
  key_rejected: msg`OpenAI rejected your key. Check it on the API keys page.`,
  no_credits: msg`Your OpenAI account is out of credits.`,
  permission: msg`OpenAI rejected your key. Check it on the API keys page.`,
  voice_gone: msg`This OpenAI voice is no longer available. Pick another voice.`,
  busy: msg`OpenAI is busy. Press play to try again.`,
  no_key: msg`Your OpenAI key was removed. Add it again on the API keys page.`,
  signed_out: msg`Sign in again to use your OpenAI voice.`,
  unreachable: msg`Folio couldn’t reach OpenAI. Press play to try again.`,
}

const ENDPOINT_TEXT: CloudText = {
  key_rejected: msg`Your endpoint rejected its key. Check it on the API keys page.`,
  no_credits: msg`Your endpoint’s account is out of credits.`,
  permission: msg`Your endpoint rejected its key. Check it on the API keys page.`,
  voice_gone: msg`Your endpoint no longer has this voice. Pick another voice.`,
  busy: msg`Your endpoint is busy. Press play to try again.`,
  no_key: msg`Your endpoint has no speech model now. Add one on the API keys page.`,
  signed_out: msg`Sign in again to use your endpoint’s voice.`,
  unreachable: msg`Folio couldn’t reach your endpoint. Check that it’s running and that this server can reach it.`,
}

const CLOUD_TEXT: Record<SpeechProvider, CloudText> = {
  elevenlabs: ELEVENLABS_TEXT,
  openai: OPENAI_TEXT,
  compatible: ENDPOINT_TEXT,
}

/**
 * The hourly limit counts every online voice; ElevenLabs keeps its own words, from before there were others. The time
 * to try again is a clock time in the page's locale, in `timeZone` or else the device's own.
 */
function rateText(
  provider: SpeechProvider,
  retryAt: number | undefined,
  locale: string,
  timeZone?: string,
): MessageDescriptor {
  if (retryAt === undefined)
    return provider === 'elevenlabs'
      ? msg`You’ve used ElevenLabs for a lot of reading this hour. Try again later.`
      : msg`You’ve read a lot aloud with online voices this hour. Try again later.`
  const time = new Date(retryAt).toLocaleTimeString(intlLocale(locale), {
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  })
  return provider === 'elevenlabs'
    ? msg`You’ve used ElevenLabs for a lot of reading this hour. Try again at ${time}.`
    : msg`You’ve read a lot aloud with online voices this hour. Try again at ${time}.`
}

const LOCAL_TEXT: Record<LocalProblemCode, MessageDescriptor> = {
  local_missing: msg`The Folio voice is no longer on this device. Download it again from Voice.`,
  local_failed: msg`The Folio voice couldn’t start on this device.`,
}

/**
 * Why reading aloud stopped, for a page in `locale`, which names the book's language in it; a time in it is in
 * `timeZone`, or else the device's own.
 */
export function problemMessage(problem: Problem, locale: string, timeZone?: string): MessageDescriptor {
  switch (problem.kind) {
    case 'no-voice': {
      const language = languageName(problem.language, intlLocale(locale))
      return msg`This device has no ${language} voice. You can add one in your system’s speech settings.`
    }
    case 'unavailable':
      return msg`This book isn’t available.`
    case 'load-failed':
      return msg`Couldn’t load the next part of the book.`
    case 'voice-failed':
      return msg`The voice stopped working. Try another voice.`
    case 'end-of-book':
      return msg`End of the book`
    case 'blocked':
      return msg`Press play to start.`
    case 'hidden':
      return msg`The device’s voice stops when Folio isn’t on screen. Press play to go on.`
    case 'local':
      return LOCAL_TEXT[problem.code]
    case 'cloud':
      if (problem.code !== 'rate') return CLOUD_TEXT[problem.provider][problem.code]
      return rateText(problem.provider, problem.retryAt, locale, timeZone)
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

/** Under the chapter's title in the sheet: about how long is left of the chapter. */
export function timeLeft(minutes: number): MessageDescriptor {
  return minutes <= 0 ? msg`Less than a minute left in this chapter` : msg`About ${minutes} min left in this chapter`
}

/** A download's size in whole megabytes, at least 1, as the Folio voice's offer and menu give it. */
const wholeMegabytes = (bytes: number): number => Math.max(1, Math.round(bytes / (1024 * 1024)))

/** The sheet's offer of the Folio voice, which downloads `bytes`. */
export function offerText(bytes: number): { title: MessageDescriptor; body: MessageDescriptor } {
  const size = wholeMegabytes(bytes)
  return {
    title: msg`Try the Folio voice`,
    body: msg`A natural voice that sounds the same on every device and works offline. About ${size} MB, downloaded once.`,
  }
}

export const DOWNLOADING_LABEL: MessageDescriptor = msg`Downloading the Folio voice`

/** How far the Folio voice's download has got: in a line of its own, or `short` in the voice menu's item. */
export const downloadingText = (percent: number, short = false): MessageDescriptor =>
  short ? msg`Downloading… ${percent}%` : msg`Downloading the Folio voice… ${percent}%`

/**
 * The line under a Folio voice in the voice menu: `labels` (where it's from, and its voice) for one on the device; how
 * far its download has got; or its size to download, which needs a connection.
 */
export function localVoiceDetail(
  voice: { state: 'absent' | 'downloading' | 'ready'; percent: number; bytes: number; labels: string | null },
  online: boolean,
): MessageDescriptor {
  const { labels } = voice
  if (voice.state === 'ready') return labels ? msg`${labels} · On this device` : msg`On this device`
  if (voice.state === 'downloading') return downloadingText(voice.percent, true)
  const size = wholeMegabytes(voice.bytes)
  return online ? msg`Download · About ${size} MB` : msg`Connect to the internet to download it.`
}

/** A Folio voice's voice, as its details in the voice menu name it. */
export const GENDER_TEXT: Record<'female' | 'male', MessageDescriptor> = {
  female: msg`female`,
  male: msg`male`,
}

/** Under the speeds while a device voice reads: Folio can't tell which voices a system caps, so it says so. */
export const DEVICE_SPEED_NOTE: MessageDescriptor = msg`Some device voices can’t go faster than 2×.`

export const LOCAL_NOTE: MessageDescriptor = msg`Plays on this device. The book’s text isn’t sent anywhere.`

/** Shown under a Kokoro voice in the voice menu. */
export const KOKORO_NOTE: MessageDescriptor = msg`Kokoro · larger download, for faster devices`

export const SLOW_NOTE: MessageDescriptor = msg`This device makes the Folio voice more slowly than it reads, so there may be pauses. A device voice may sound smoother.`

/** The voice menu's item that removes the Folio voices, which take `bytes`. */
export function removeLabel(bytes: number): MessageDescriptor {
  const size = wholeMegabytes(bytes)
  return msg`Remove Folio voices from this device (${size} MB)`
}

export type DownloadNotice = { kind: 'ready' } | { kind: 'failed' } | { kind: 'no_room'; bytes: number }

/** The toast once a Folio voice's download ends. */
export function noticeMessage(notice: DownloadNotice): MessageDescriptor {
  switch (notice.kind) {
    case 'ready':
      return msg`The Folio voice is ready.`
    case 'failed':
      return msg`Couldn’t download the Folio voice. Check your connection and try again.`
    case 'no_room': {
      const size = wholeMegabytes(notice.bytes)
      return msg`There isn’t room on this device for the Folio voice (${size} MB).`
    }
  }
}
