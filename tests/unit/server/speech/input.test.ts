import { describe, expect, it } from 'vitest'
import { parseSpeakInput } from '~/server/speech/input'
import { privateBookSlug } from '~/shared/content/book-slug'

const span = {
  book: 'pride-and-prejudice',
  chapter: 0,
  voice: 'StubVoiceAria01',
  position: { chapter: 'chapter-1', page: 1 },
  start: 0,
  end: 57,
}

describe('parseSpeakInput', () => {
  it('takes a span on a page, at 64 kbps unless asked for the standard rate', () => {
    expect(parseSpeakInput(span)).toEqual({ ...span, format: 'low', kind: 'span', provider: 'elevenlabs' })
    expect(parseSpeakInput({ ...span, format: 'standard' })).toMatchObject({ format: 'standard' })
    expect(parseSpeakInput({ ...span, position: { printedPage: 112 } })).toMatchObject({
      position: { printedPage: 112 },
    })
  })

  it('takes the chapter’s intro instead of a span, never both', () => {
    const intro = {
      book: privateBookSlug('6f1c0000-0000-4000-8000-000000000001'),
      chapter: 3,
      voice: 'Abc',
      intro: true,
    }
    expect(parseSpeakInput(intro)).toEqual({
      ...intro,
      format: 'low',
      kind: 'intro',
      provider: 'elevenlabs',
      intro: undefined,
    })
    expect(parseSpeakInput({ ...intro, intro: false })).toBeNull()
    expect(parseSpeakInput({ ...span, intro: true })).toBeNull()
    expect(parseSpeakInput({ ...intro, start: 0 })).toBeNull()
  })

  it('refuses unknown fields, text above all', () => {
    expect(parseSpeakInput({ ...span, text: 'Say this instead.' })).toBeNull()
    expect(parseSpeakInput({ ...span, model: 'eleven_v4' })).toBeNull()
    expect(parseSpeakInput(null)).toBeNull()
    expect(parseSpeakInput([span])).toBeNull()
    expect(parseSpeakInput('span')).toBeNull()
  })

  it('checks every field’s limits', () => {
    const bad: Record<string, unknown>[] = [
      { book: 'Not A Slug' },
      { book: 'x'.repeat(201) },
      { book: undefined },
      { chapter: -1 },
      { chapter: 1.5 },
      { chapter: 100_001 },
      { chapter: '0' },
      { voice: '' },
      { voice: '../../v1/user' },
      { voice: 'x'.repeat(65) },
      { voice: 42 },
      { format: 'high' },
      { position: { chapter: 'chapter-1' } },
      { position: { chapter: 'chapter-1', page: 0 } },
      { position: undefined },
      { start: -1 },
      { start: 57 },
      { start: 60 },
      { end: 100_001 },
      { end: 2.5 },
      { start: undefined },
    ]
    for (const patch of bad) expect(parseSpeakInput({ ...span, ...patch }), JSON.stringify(patch)).toBeNull()
    expect(parseSpeakInput({ ...span, start: 0, end: 100_000 })).not.toBeNull()
    expect(parseSpeakInput({ ...span, chapter: 100_000 })).not.toBeNull()
  })

  it('reads a request with no provider as ElevenLabs, as a tab on the previous release sends it', () => {
    expect(parseSpeakInput(span)).toMatchObject({ provider: 'elevenlabs', voice: 'StubVoiceAria01' })
    expect(parseSpeakInput({ ...span, provider: 'elevenlabs' })).toMatchObject({ provider: 'elevenlabs' })
  })

  it('takes an OpenAI voice only from OpenAI’s own list', () => {
    expect(parseSpeakInput({ ...span, provider: 'openai', voice: 'marin' })).toMatchObject({
      provider: 'openai',
      voice: 'marin',
    })
    for (const voice of ['StubVoiceAria01', 'Marin', 'nova2', 'af_bella', ''])
      expect(parseSpeakInput({ ...span, provider: 'openai', voice }), voice).toBeNull()
  })

  it('takes an endpoint voice by its own rule, Kokoro’s mixes included', () => {
    for (const voice of ['af_heart', 'af_bella(2)+af_sky(1)', 'en-US.v1', 'x'.repeat(100)])
      expect(parseSpeakInput({ ...span, provider: 'compatible', voice }), voice).toMatchObject({
        provider: 'compatible',
        voice,
      })
    for (const voice of ['', 'x'.repeat(101), 'af heart', '../voices', 'a/b', 'a?b', 'ä'])
      expect(parseSpeakInput({ ...span, provider: 'compatible', voice }), voice).toBeNull()
  })

  it('keeps ElevenLabs voices to their own rule', () => {
    expect(parseSpeakInput({ ...span, voice: 'af_heart' })).toBeNull()
    expect(parseSpeakInput({ ...span, provider: 'elevenlabs', voice: 'af_bella(2)' })).toBeNull()
  })

  it('refuses a provider it doesn’t know', () => {
    for (const provider of ['anthropic', 'OpenAI', '', null, 1])
      expect(parseSpeakInput({ ...span, provider }), String(provider)).toBeNull()
  })
})
