import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { QUESTION_MAX } from '~/client/features/ask/ask-client'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { isOneOf } from '~/shared/lib/json-shape'

export type VoiceErrorCode =
  | 'no-speech'
  | 'empty'
  | 'not-allowed'
  | 'service-not-allowed'
  | 'audio-capture'
  | 'network'
  | 'language-not-supported'
  | 'unsupported'
  | 'download-failed'
  | 'too-long'
  | 'voice-failed'
  | 'failed'

const BROWSER_CODES: readonly VoiceErrorCode[] = [
  'no-speech',
  'not-allowed',
  'service-not-allowed',
  'audio-capture',
  'network',
  'language-not-supported',
]

export const voiceErrorCode = (code: string): VoiceErrorCode => (isOneOf(code, BROWSER_CODES) ? code : 'failed')

export type Vendor = 'Google' | 'Microsoft' | 'Apple' | null

/** The book's language, from its tag such as `fr-CA`, by name in the page's `locale`: “French” in English. */
export function bookLanguageName(lang: string, locale: string): string {
  const base = lang.replace(/_/g, '-').toLowerCase().split('-')[0] ?? ''
  try {
    return new Intl.DisplayNames([intlLocale(locale)], { type: 'language' }).of(base) ?? lang
  } catch {
    return lang
  }
}

/** Why speech wasn't turned into a question, in a notice above the question box. `language` is the book's, by name. */
export function voiceErrorText(code: VoiceErrorCode, language: string): MessageDescriptor {
  switch (code) {
    case 'no-speech':
    case 'empty':
      return msg`Didn’t catch anything. Press the microphone and try again.`
    case 'not-allowed':
      return msg`Folio can’t use the microphone. Allow it in your browser’s site settings, then try again.`
    case 'service-not-allowed':
      return msg`Your browser won’t recognise speech here. Check its speech or privacy settings.`
    case 'audio-capture':
      return msg`No microphone was found.`
    case 'network':
      return msg`Speech recognition needs a connection right now. Check it and try again.`
    case 'language-not-supported':
    case 'unsupported':
      return msg`Your browser can’t recognise ${language} speech. You can still type your question.`
    case 'download-failed':
      return msg`Couldn’t download speech recognition. Try again, or use online recognition.`
    case 'too-long': {
      const limit = QUESTION_MAX
      return msg`${plural(limit, {
        one: 'That was longer than a question can be (# character). Try a shorter one.',
        other: 'That was longer than a question can be (# characters). Try a shorter one.',
      })}`
    }
    case 'voice-failed':
      return msg`The voice stopped working. Try another voice in read aloud.`
    default:
      return msg`Speech recognition stopped. Try again.`
  }
}

export const offerText = (language: string): MessageDescriptor =>
  msg`Download speech recognition for ${language}? It’s recognised on this device, so nothing you say leaves it. Your browser downloads it once.`

export const downloadingText = (language: string): MessageDescriptor =>
  msg`Downloading speech recognition for ${language}…`

export const READY_TEXT = msg`Speech recognition is ready.`

/** The note before online recognition starts, naming who turns speech into text when the browser's maker is known. */
export function consentText(vendor: Vendor): MessageDescriptor {
  return vendor
    ? msg`To turn your voice into text, your browser sends what you say to ${vendor}. Folio gets only the text.`
    : msg`To turn your voice into text, your browser sends what you say to your browser’s maker. Folio gets only the text.`
}

/** The line under the online recognition switch, naming who turns speech into text when the browser's maker is known. */
export function onlineLine(vendor: Vendor): MessageDescriptor {
  return vendor
    ? msg`Your browser sends what you say to ${vendor} to turn it into text.`
    : msg`Your browser sends what you say to your browser’s maker to turn it into text.`
}

export const LOCAL_LINE = msg`Recognised on this device. Nothing you say leaves it.`

export const languageLine = (language: string): MessageDescriptor =>
  msg`Speech is recognised in ${language}, the book’s language.`

export const ELEVENLABS_NOTE = msg`Answers are read by your device’s voice. Your online voice reads only the book.`

export const STATUS: Record<'listening' | 'sending' | 'speaking', MessageDescriptor> = {
  listening: msg`Listening…`,
  sending: msg`Sending your question…`,
  speaking: msg`Reading the answer…`,
}
