import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import {
  bookLanguageName,
  consentText,
  downloadingText,
  ELEVENLABS_NOTE,
  LOCAL_LINE,
  languageLine,
  offerText,
  onlineLine,
  READY_TEXT,
  STATUS,
  type VoiceErrorCode,
  voiceErrorCode,
  voiceErrorText,
} from '~/client/features/ask-voice/voice-messages'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

/** A message as the voice controls show it, in English. */
const said = (message: MessageDescriptor) => testI18n('en')._(message)

describe('voiceErrorText', () => {
  it.each<[VoiceErrorCode, string]>([
    ['no-speech', 'Didn’t catch anything. Press the microphone and try again.'],
    ['empty', 'Didn’t catch anything. Press the microphone and try again.'],
    ['not-allowed', 'Folio can’t use the microphone. Allow it in your browser’s site settings, then try again.'],
    ['service-not-allowed', 'Your browser won’t recognise speech here. Check its speech or privacy settings.'],
    ['audio-capture', 'No microphone was found.'],
    ['network', 'Speech recognition needs a connection right now. Check it and try again.'],
    ['language-not-supported', 'Your browser can’t recognise English speech. You can still type your question.'],
    ['unsupported', 'Your browser can’t recognise English speech. You can still type your question.'],
    ['download-failed', 'Couldn’t download speech recognition. Try again, or use online recognition.'],
    ['too-long', 'That was longer than a question can be (2,000 characters). Try a shorter one.'],
    ['voice-failed', 'The voice stopped working. Try another voice in read aloud.'],
    ['failed', 'Speech recognition stopped. Try again.'],
  ])('%s', (code, text) => {
    expect(said(voiceErrorText(code, 'English'))).toBe(text)
  })

  it('names the book’s language', () => {
    expect(said(voiceErrorText('unsupported', 'Turkish'))).toContain('Turkish speech')
  })
})

describe('voiceErrorCode', () => {
  it('keeps the browser’s codes and makes anything else failed', () => {
    expect(voiceErrorCode('not-allowed')).toBe('not-allowed')
    expect(voiceErrorCode('no-speech')).toBe('no-speech')
    expect(voiceErrorCode('phrases-not-supported')).toBe('failed')
    expect(voiceErrorCode('bad-grammar')).toBe('failed')
    expect(voiceErrorCode('')).toBe('failed')
  })
})

describe('the offer, the consent and the menu', () => {
  it('fills in the language', () => {
    expect(said(offerText('English'))).toBe(
      'Download speech recognition for English? It’s recognised on this device, so nothing you say leaves it. Your browser downloads it once.',
    )
    expect(said(downloadingText('French'))).toBe('Downloading speech recognition for French…')
    expect(said(languageLine('English'))).toBe('Speech is recognised in English, the book’s language.')
  })

  it('names the vendor, or the browser’s maker', () => {
    expect(said(consentText('Google'))).toBe(
      'To turn your voice into text, your browser sends what you say to Google. Folio gets only the text.',
    )
    expect(said(consentText('Apple'))).toContain('to Apple.')
    expect(said(consentText(null))).toContain('to your browser’s maker.')
    expect(said(onlineLine('Microsoft'))).toBe('Your browser sends what you say to Microsoft to turn it into text.')
    expect(said(onlineLine(null))).toBe('Your browser sends what you say to your browser’s maker to turn it into text.')
  })

  it('has the fixed lines', () => {
    expect(said(READY_TEXT)).toBe('Speech recognition is ready.')
    expect(said(LOCAL_LINE)).toBe('Recognised on this device. Nothing you say leaves it.')
    expect(said(ELEVENLABS_NOTE)).toBe(
      'Answers are read by your device’s voice. Your online voice reads only the book.',
    )
    expect({
      listening: said(STATUS.listening),
      sending: said(STATUS.sending),
      speaking: said(STATUS.speaking),
    }).toEqual({
      listening: 'Listening…',
      sending: 'Sending your question…',
      speaking: 'Reading the answer…',
    })
  })
})

describe('in another language', () => {
  it('translates every line, leaving the book’s language and the browser’s maker as names', () => {
    const pseudo = testI18n('en-XA')
    const codes: VoiceErrorCode[] = ['no-speech', 'not-allowed', 'service-not-allowed', 'audio-capture', 'network']
    const lines = [
      ...codes.map((code) => voiceErrorText(code, 'Fŕēñćĥ')),
      ...(['unsupported', 'download-failed', 'too-long', 'voice-failed', 'failed'] as const).map((code) =>
        voiceErrorText(code, 'Fŕēñćĥ'),
      ),
      offerText('Fŕēñćĥ'),
      downloadingText('Fŕēñćĥ'),
      languageLine('Fŕēñćĥ'),
      consentText('Google'),
      consentText(null),
      onlineLine('Apple'),
      onlineLine(null),
      READY_TEXT,
      LOCAL_LINE,
      ELEVENLABS_NOTE,
      ...Object.values(STATUS),
    ]
    expect(
      untranslatedWords(
        lines.map((line) => pseudo._(line)),
        ['Folio', 'Google', 'Apple'],
      ),
    ).toEqual([])
  })

  it('names the book’s language in the page’s locale', () => {
    expect(bookLanguageName('fr-CA', 'en')).toBe('French')
    expect(bookLanguageName('de_AT', 'de')).toBe('Deutsch')
    expect(bookLanguageName('!!', 'en')).toBe('!!')
  })
})
