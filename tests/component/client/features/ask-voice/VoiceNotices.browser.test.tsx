import '~/client/styles/app.css'
import { describe, expect, it } from 'vitest'
import type { AskVoice } from '~/client/features/ask-voice/use-ask-voice'
import { VoiceNotices } from '~/client/features/ask-voice/VoiceNotices'
import { voiceAt } from '../../../../support/client/ask-voice'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'

/**
 * Each notice Ask's voice shows above the question box: the offer to download recognition, and after it failed, the
 * download, the note before online recognition, an error, recognition ready, the note about an online voice, and the
 * status while listening, sending and speaking. The book's language is accented, as data.
 */
const STATES: [string, AskVoice][] = [
  ['the offer to download recognition', voiceAt({ phase: 'offer' })],
  ['the offer, after a download failed', voiceAt({ phase: 'offer', failed: true })],
  ['downloading', voiceAt({ phase: 'downloading' })],
  ['the note before online recognition', voiceAt({ phase: 'consent' })],
  ['the note, from a browser of unknown make', voiceAt({ phase: 'consent' }, { vendor: null })],
  ['an error', voiceAt({ phase: 'error', error: 'not-allowed' })],
  ['a question too long', voiceAt({ phase: 'error', error: 'too-long' })],
  ['the book’s language not recognised', voiceAt({ phase: 'error', error: 'language-not-supported' })],
  ['recognition ready, with the online voice note', voiceAt({ ready: true }, { elevenLabsNote: true })],
  ['listening', voiceAt({ phase: 'listening' })],
  ['sending', voiceAt({ phase: 'sending' })],
  ['speaking', voiceAt({ phase: 'speaking' })],
]

const show = (voice: AskVoice, locale: TestLocale) => mount(<VoiceNotices voice={voice} />, { locale })

describe('the voice notices’ text', () => {
  it.each(STATES)('reads in English as it did before translation: %s', (_state, voice) => {
    show(voice, 'en')
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', (_state, voice) => {
    show(voice, 'en-XA')
    expect(untranslatedWords(visibleText(document.body), ['Folio', 'Google'])).toEqual([])
  })
})
