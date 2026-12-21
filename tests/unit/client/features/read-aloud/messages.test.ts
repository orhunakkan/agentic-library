import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import type { Problem } from '~/client/features/read-aloud/controller'
import {
  DEVICE_SPEED_NOTE,
  DOWNLOADING_LABEL,
  downloadingText,
  GENDER_TEXT,
  KOKORO_NOTE,
  keysSection,
  LOCAL_NOTE,
  localVoiceDetail,
  noticeMessage,
  offersDeviceVoice,
  offerText,
  problemMessage,
  removeLabel,
  SLOW_NOTE,
  timeLeft,
} from '~/client/features/read-aloud/messages'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const pseudo = testI18n('en-XA')
const said = (message: MessageDescriptor) => english._(message)

describe('problemMessage', () => {
  it('says why reading stopped, in plain words', () => {
    expect(said(problemMessage({ kind: 'no-voice', language: 'tr' }, 'en'))).toBe(
      'This device has no Turkish voice. You can add one in your system’s speech settings.',
    )
    expect(said(problemMessage({ kind: 'unavailable' }, 'en'))).toBe('This book isn’t available.')
    expect(said(problemMessage({ kind: 'load-failed' }, 'en'))).toBe('Couldn’t load the next part of the book.')
    expect(said(problemMessage({ kind: 'voice-failed' }, 'en'))).toBe('The voice stopped working. Try another voice.')
    expect(said(problemMessage({ kind: 'end-of-book' }, 'en'))).toBe('End of the book')
  })

  it('says why a device voice stopped when the page was hidden, and how to go on', () => {
    expect(said(problemMessage({ kind: 'hidden' }, 'en'))).toBe(
      'The device’s voice stops when Folio isn’t on screen. Press play to go on.',
    )
    expect(offersDeviceVoice({ kind: 'hidden' })).toBe(false)
  })

  it('asks for a press when the browser blocked playback, whichever voice was speaking', () => {
    expect(said(problemMessage({ kind: 'blocked' }, 'en'))).toBe('Press play to start.')
    expect(keysSection({ kind: 'blocked' })).toBeNull()
    expect(offersDeviceVoice({ kind: 'blocked' })).toBe(false)
  })
})

describe('ElevenLabs problems', () => {
  it('say what to do, each in its own words', () => {
    const say = (code: string) =>
      said(problemMessage({ kind: 'cloud', code: code as never, provider: 'elevenlabs' }, 'en'))
    expect(say('key_rejected')).toBe('ElevenLabs rejected your key. Check it on the API keys page.')
    expect(say('no_credits')).toBe('Your ElevenLabs account is out of credits.')
    expect(say('permission')).toBe(
      'Your ElevenLabs key isn’t allowed to make speech. Allow it Text to Speech in ElevenLabs.',
    )
    expect(say('voice_gone')).toBe('This ElevenLabs voice is no longer available. Pick another voice.')
    expect(say('busy')).toBe('ElevenLabs is busy. Press play to try again.')
    expect(say('no_key')).toBe('Your ElevenLabs key was removed. Add it again on the API keys page.')
    expect(say('signed_out')).toBe('Sign in again to use your ElevenLabs voice.')
    expect(say('unreachable')).toBe('Folio couldn’t reach the voice’s server. Press play to try again.')
  })

  it('say when the hourly limit allows more, in the reader’s time', () => {
    const retryAt = Date.UTC(2026, 10, 7, 14, 5)
    expect(said(problemMessage({ kind: 'cloud', code: 'rate', provider: 'elevenlabs', retryAt }, 'en', 'UTC'))).toBe(
      'You’ve used ElevenLabs for a lot of reading this hour. Try again at 14:05.',
    )
    expect(
      said(problemMessage({ kind: 'cloud', code: 'rate', provider: 'elevenlabs', retryAt }, 'en', 'Europe/Istanbul')),
    ).toContain('at 17:05.')
    expect(said(problemMessage({ kind: 'cloud', code: 'rate', provider: 'elevenlabs' }, 'en'))).toBe(
      'You’ve used ElevenLabs for a lot of reading this hour. Try again later.',
    )
  })

  it('link to the API keys page for the key’s problems, and offer the device voice unless Play fixes it', () => {
    expect(keysSection({ kind: 'cloud', code: 'key_rejected', provider: 'elevenlabs' })).toBe('elevenlabs')
    expect(keysSection({ kind: 'cloud', code: 'no_key', provider: 'elevenlabs' })).toBe('elevenlabs')
    expect(keysSection({ kind: 'cloud', code: 'no_credits', provider: 'elevenlabs' })).toBeNull()
    expect(keysSection({ kind: 'voice-failed' })).toBeNull()
    expect(keysSection(null)).toBeNull()
    expect(offersDeviceVoice({ kind: 'cloud', code: 'no_credits', provider: 'elevenlabs' })).toBe(true)
    expect(offersDeviceVoice({ kind: 'cloud', code: 'voice_gone', provider: 'elevenlabs' })).toBe(true)
    expect(offersDeviceVoice({ kind: 'cloud', code: 'busy', provider: 'elevenlabs' })).toBe(false)
    expect(offersDeviceVoice({ kind: 'load-failed' })).toBe(false)
    expect(offersDeviceVoice(null)).toBe(false)
  })
})

describe('OpenAI and endpoint problems', () => {
  const openai = (code: string) =>
    said(problemMessage({ kind: 'cloud', code: code as never, provider: 'openai' }, 'en'))
  const own = (code: string) =>
    said(problemMessage({ kind: 'cloud', code: code as never, provider: 'compatible' }, 'en'))

  it('name OpenAI and say what to do', () => {
    expect(openai('key_rejected')).toBe('OpenAI rejected your key. Check it on the API keys page.')
    expect(openai('no_credits')).toBe('Your OpenAI account is out of credits.')
    expect(openai('busy')).toBe('OpenAI is busy. Press play to try again.')
    expect(openai('voice_gone')).toBe('This OpenAI voice is no longer available. Pick another voice.')
    expect(openai('no_key')).toBe('Your OpenAI key was removed. Add it again on the API keys page.')
    expect(openai('unreachable')).toBe('Folio couldn’t reach OpenAI. Press play to try again.')
    expect(openai('signed_out')).toBe('Sign in again to use your OpenAI voice.')
    expect(openai('permission')).toBe('OpenAI rejected your key. Check it on the API keys page.')
  })

  it('name the reader’s endpoint and say what to do', () => {
    expect(own('unreachable')).toBe(
      'Folio couldn’t reach your endpoint. Check that it’s running and that this server can reach it.',
    )
    expect(own('no_key')).toBe('Your endpoint has no speech model now. Add one on the API keys page.')
    expect(own('key_rejected')).toBe('Your endpoint rejected its key. Check it on the API keys page.')
    expect(own('permission')).toBe('Your endpoint rejected its key. Check it on the API keys page.')
    expect(own('no_credits')).toBe('Your endpoint’s account is out of credits.')
    expect(own('busy')).toBe('Your endpoint is busy. Press play to try again.')
    expect(own('voice_gone')).toBe('Your endpoint no longer has this voice. Pick another voice.')
    expect(own('signed_out')).toBe('Sign in again to use your endpoint’s voice.')
  })

  it('say the hourly limit counts every online voice', () => {
    const retryAt = Date.UTC(2026, 10, 7, 14, 5)
    for (const provider of ['openai', 'compatible'] as const) {
      expect(said(problemMessage({ kind: 'cloud', code: 'rate', provider, retryAt }, 'en', 'UTC'))).toBe(
        'You’ve read a lot aloud with online voices this hour. Try again at 14:05.',
      )
      expect(said(problemMessage({ kind: 'cloud', code: 'rate', provider }, 'en'))).toBe(
        'You’ve read a lot aloud with online voices this hour. Try again later.',
      )
    }
  })

  it('link to their own section of the API keys page', () => {
    expect(keysSection({ kind: 'cloud', code: 'key_rejected', provider: 'openai' })).toBe('openai')
    expect(keysSection({ kind: 'cloud', code: 'no_key', provider: 'openai' })).toBe('openai')
    expect(keysSection({ kind: 'cloud', code: 'unreachable', provider: 'openai' })).toBeNull()
    for (const code of ['key_rejected', 'no_key', 'unreachable'] as const)
      expect(keysSection({ kind: 'cloud', code, provider: 'compatible' }), code).toBe('compatible')
    expect(keysSection({ kind: 'cloud', code: 'busy', provider: 'compatible' })).toBeNull()
    expect(keysSection({ kind: 'cloud', code: 'no_key', provider: 'elevenlabs' })).toBe('elevenlabs')
    expect(keysSection({ kind: 'cloud', code: 'no_key', provider: 'compatible' })).toBe('compatible')
    expect(keysSection({ kind: 'cloud', code: 'busy', provider: 'openai' })).toBeNull()
    expect(keysSection(null)).toBeNull()
  })

  it('offer the device voice for an endpoint it couldn’t reach, but not while one is busy', () => {
    expect(offersDeviceVoice({ kind: 'cloud', code: 'unreachable', provider: 'compatible' })).toBe(true)
    expect(offersDeviceVoice({ kind: 'cloud', code: 'busy', provider: 'openai' })).toBe(false)
  })
})

describe('timeLeft', () => {
  it('estimates the minutes left in the chapter', () => {
    expect(said(timeLeft(14))).toBe('About 14 min left in this chapter')
    expect(said(timeLeft(0))).toBe('Less than a minute left in this chapter')
  })
})

describe('the Folio voice', () => {
  it('says its problems and offers the device voice for both', () => {
    expect(said(problemMessage({ kind: 'local', code: 'local_missing' }, 'en'))).toBe(
      'The Folio voice is no longer on this device. Download it again from Voice.',
    )
    expect(said(problemMessage({ kind: 'local', code: 'local_failed' }, 'en'))).toBe(
      'The Folio voice couldn’t start on this device.',
    )
    expect(offersDeviceVoice({ kind: 'local', code: 'local_missing' })).toBe(true)
    expect(offersDeviceVoice({ kind: 'local', code: 'local_failed' })).toBe(true)
    expect(keysSection({ kind: 'local', code: 'local_failed' })).toBeNull()
  })

  it('offers itself with the first download’s size', () => {
    const offer = offerText(96_789_939)
    expect({ title: said(offer.title), body: said(offer.body) }).toEqual({
      title: 'Try the Folio voice',
      body: 'A natural voice that sounds the same on every device and works offline. About 92 MB, downloaded once.',
    })
  })

  it('counts a download in the sheet and the menu', () => {
    expect(said(downloadingText(45))).toBe('Downloading the Folio voice… 45%')
    expect(said(downloadingText(45, true))).toBe('Downloading… 45%')
    expect(said(DOWNLOADING_LABEL)).toBe('Downloading the Folio voice')
  })

  it('describes each voice in the menu', () => {
    const voice = { state: 'ready' as const, percent: 0, bytes: 63_228_626, labels: 'United Kingdom · female' }
    expect(said(localVoiceDetail(voice, true))).toBe('United Kingdom · female · On this device')
    expect(said(localVoiceDetail({ ...voice, labels: null }, false))).toBe('On this device')
    expect(said(localVoiceDetail({ ...voice, state: 'absent' }, true))).toBe('Download · About 60 MB')
    expect(said(localVoiceDetail({ ...voice, state: 'absent' }, false))).toBe('Connect to the internet to download it.')
    expect(said(localVoiceDetail({ ...voice, state: 'downloading', percent: 12 }, true))).toBe('Downloading… 12%')
    expect(said(LOCAL_NOTE)).toBe('Plays on this device. The book’s text isn’t sent anywhere.')
    expect(said(KOKORO_NOTE)).toBe('Kokoro · larger download, for faster devices')
    expect(said(SLOW_NOTE)).toMatch(/^This device makes the Folio voice more slowly than it reads/)
    expect(said(removeLabel(63_228_626))).toBe('Remove Folio voices from this device (60 MB)')
  })

  it('ends a download with a toast', () => {
    expect(said(noticeMessage({ kind: 'ready' }))).toBe('The Folio voice is ready.')
    expect(said(noticeMessage({ kind: 'failed' }))).toBe(
      'Couldn’t download the Folio voice. Check your connection and try again.',
    )
    expect(said(noticeMessage({ kind: 'no_room', bytes: 96_789_939 }))).toBe(
      'There isn’t room on this device for the Folio voice (92 MB).',
    )
  })
})

describe('in the pseudo-locale', () => {
  const PROVIDERS = ['elevenlabs', 'openai', 'compatible'] as const
  const CODES = [
    'key_rejected',
    'no_credits',
    'permission',
    'voice_gone',
    'busy',
    'no_key',
    'signed_out',
    'unreachable',
    'rate',
  ] as const
  const problems: Problem[] = [
    { kind: 'no-voice', language: 'tr' },
    { kind: 'unavailable' },
    { kind: 'load-failed' },
    { kind: 'voice-failed' },
    { kind: 'end-of-book' },
    { kind: 'blocked' },
    { kind: 'hidden' },
    { kind: 'local', code: 'local_missing' },
    { kind: 'local', code: 'local_failed' },
    ...PROVIDERS.flatMap((provider) =>
      CODES.flatMap((code) => [
        { kind: 'cloud', code, provider } as const,
        { kind: 'cloud', code, provider, retryAt: Date.UTC(2026, 10, 7, 14, 5) } as const,
      ]),
    ),
  ]

  it('leaves no English in any problem, the time and the language included', () => {
    const texts = problems.map((problem) => pseudo._(problemMessage(problem, 'en-XA', 'UTC')))
    /** Intl has no data for the pseudo-locale, so it names the language and writes the time in English. */
    const intl = ['Turkish', 'AM', 'PM']
    expect(untranslatedWords(texts, ['Folio', 'ElevenLabs', 'OpenAI', 'API', ...intl])).toEqual([])
  })

  it('leaves no English in the Folio voice’s offer, menu and notices', () => {
    const voice = { state: 'ready' as const, percent: 0, bytes: 63_228_626, labels: 'Ũńĩţéđ Ķĩńĝđőḿ' }
    const offer = offerText(96_789_939)
    const texts = [
      offer.title,
      offer.body,
      DOWNLOADING_LABEL,
      downloadingText(45),
      downloadingText(45, true),
      localVoiceDetail(voice, true),
      localVoiceDetail({ ...voice, labels: null }, true),
      localVoiceDetail({ ...voice, state: 'absent' }, true),
      localVoiceDetail({ ...voice, state: 'absent' }, false),
      GENDER_TEXT.female,
      GENDER_TEXT.male,
      DEVICE_SPEED_NOTE,
      KOKORO_NOTE,
      LOCAL_NOTE,
      SLOW_NOTE,
      removeLabel(63_228_626),
      noticeMessage({ kind: 'ready' }),
      noticeMessage({ kind: 'failed' }),
      noticeMessage({ kind: 'no_room', bytes: 96_789_939 }),
      timeLeft(14),
      timeLeft(0),
    ].map((message) => pseudo._(message))
    expect(untranslatedWords(texts, ['Folio', 'Kokoro', 'MB'])).toEqual([])
  })
})
