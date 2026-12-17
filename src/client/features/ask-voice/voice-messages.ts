import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { QUESTION_MAX } from '~/client/features/ask/ask-client'
import { languageName } from '~/client/features/read-aloud/voices'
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
export const bookLanguageName = (lang: string, locale: string): string => languageName(lang, intlLocale(locale))

/**
 * Why speech wasn't turned into a question, in a notice above the question box. `language` is the book's, by name, and
 * `vendor` the browser's maker, as Apple's devices refuse speech where Siri and Dictation are off.
 */
export function voiceErrorText(code: VoiceErrorCode, language: string, vendor: Vendor = null): MessageDescriptor {
  switch (code) {
    case 'no-speech':
    case 'empty':
      return msg`Didn’t catch anything. Press the microphone and try again.`
    case 'not-allowed':
      return msg`Folio can’t use the microphone. Allow it in your browser’s site settings, then try again.`
    case 'service-not-allowed':
      return vendor === 'Apple'
        ? msg`Your browser won’t recognise speech here. Check that Siri or Dictation is on in your settings. If you opened Folio from your Home Screen, try it in Safari.`
        : msg`Your browser won’t recognise speech here. Check its speech or privacy settings.`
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

/** What a conversation is doing, in the bar that holds End conversation. Answering says the microphone is on. */
export const CONVERSATION_STATUS: Record<'listening' | 'sending' | 'speaking', MessageDescriptor> = {
  listening: msg`Listening. Ask something, or stay quiet to finish.`,
  sending: msg`Thinking…`,
  speaking: msg`Answering. The microphone is on: talk to interrupt.`,
}

export const ANSWERING_MIC_OFF = msg`Answering. The microphone is off: press it to interrupt.`

/** How the last conversation ended, shown and announced once it has. The 20 is `MAX_QUESTIONS`. */
export const CONVERSATION_ENDED: Record<'ended' | 'carried-on' | 'limit', MessageDescriptor> = {
  ended: msg`Conversation ended.`,
  'carried-on': msg`Conversation ended. Your book plays on.`,
  limit: msg`Conversation ended after 20 questions. Start another to go on.`,
}

/** The one thing a screen reader is told while a conversation is on. */
export const CONVERSATION_STARTED = msg`Conversation started. Press Escape to end it.`

/** Added to the note before online recognition, when a conversation asks. */
export const CONVERSATION_CONSENT = msg`In a conversation, the microphone opens again after each answer.`

export const INTERRUPT_NOTE = msg`Turn this off if a screen reader or other sound in the room keeps interrupting.`
