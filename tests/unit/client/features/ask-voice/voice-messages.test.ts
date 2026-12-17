import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import {
  ANSWERING_MIC_OFF,
  bookLanguageName,
  CONVERSATION_CONSENT,
  CONVERSATION_ENDED,
  CONVERSATION_STARTED,
  CONVERSATION_STATUS,
  consentText,
  downloadingText,
  ELEVENLABS_NOTE,
  INTERRUPT_NOTE,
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

  it('says where to look on Apple’s devices when speech isn’t allowed', () => {
    expect(said(voiceErrorText('service-not-allowed', 'English', 'Apple'))).toBe(
      'Your browser won’t recognise speech here. Check that Siri or Dictation is on in your settings. If you opened Folio from your Home Screen, try it in Safari.',
    )
    expect(said(voiceErrorText('service-not-allowed', 'English', 'Google'))).toBe(
      'Your browser won’t recognise speech here. Check its speech or privacy settings.',
    )
    expect(said(voiceErrorText('not-allowed', 'English', 'Apple'))).toContain(
      'Allow it in your browser’s site settings',
    )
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

describe('a conversation', () => {
  it('has the words the issue gives', () => {
    expect(said(CONVERSATION_STATUS.listening)).toBe('Listening. Ask something, or stay quiet to finish.')
    expect(said(CONVERSATION_STATUS.sending)).toBe('Thinking…')
    expect(said(CONVERSATION_STATUS.speaking)).toBe('Answering. The microphone is on: talk to interrupt.')
    expect(said(ANSWERING_MIC_OFF)).toBe('Answering. The microphone is off: press it to interrupt.')
    expect(said(CONVERSATION_ENDED.ended)).toBe('Conversation ended.')
    expect(said(CONVERSATION_ENDED['carried-on'])).toBe('Conversation ended. Your book plays on.')
    expect(said(CONVERSATION_ENDED.limit)).toBe('Conversation ended after 20 questions. Start another to go on.')
    expect(said(CONVERSATION_STARTED)).toBe('Conversation started. Press Escape to end it.')
    expect(said(CONVERSATION_CONSENT)).toBe('In a conversation, the microphone opens again after each answer.')
    expect(said(INTERRUPT_NOTE)).toBe('Turn this off if a screen reader or other sound in the room keeps interrupting.')
  })
})

describe('in another language', () => {
  it('translates every line, leaving the book’s language and the browser’s maker as names', () => {
    const pseudo = testI18n('en-XA')
    const codes: VoiceErrorCode[] = ['no-speech', 'not-allowed', 'service-not-allowed', 'audio-capture', 'network']
    const lines = [
      ...codes.map((code) => voiceErrorText(code, 'Fŕēñćĥ')),
      voiceErrorText('service-not-allowed', 'Fŕēñćĥ', 'Apple'),
      CONVERSATION_CONSENT,
      ...Object.values(CONVERSATION_STATUS),
      ...Object.values(CONVERSATION_ENDED),
      CONVERSATION_STARTED,
      ANSWERING_MIC_OFF,
      INTERRUPT_NOTE,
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
