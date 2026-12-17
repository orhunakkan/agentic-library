import { describe, expect, it } from 'vitest'
import { readerSpeech } from '~/client/features/ask-voice/echo'

const SAID = 'It is a truth universally acknowledged that a single man must be in want of a wife.'

describe('readerSpeech', () => {
  it('is nothing while the microphone hears only Folio’s own sentence, in any case', () => {
    expect(readerSpeech('it is a truth universally acknowledged', SAID, 'en')).toBeNull()
    expect(readerSpeech('IT IS A TRUTH', SAID, 'en')).toBeNull()
    expect(readerSpeech('', SAID, 'en')).toBeNull()
  })

  it('is nothing for Folio’s sentence with a word misheard, as one stray word never interrupts', () => {
    expect(readerSpeech('it is a tooth universally acknowledged that a single man', SAID, 'en')).toBeNull()
    expect(readerSpeech('Bingley', SAID, 'en')).toBeNull()
  })

  it('is the reader’s words from where they start, when they talk in the middle of it', () => {
    expect(readerSpeech('it is a truth universally wait who is Darcy', SAID, 'en')).toBe('wait who is Darcy')
  })

  it('is the reader’s when the answer’s words come in another order', () => {
    expect(readerSpeech('wife want single', SAID, 'en')).toBe('wife want single')
  })

  it('tells a question in Japanese, which has no spaces, from the answer it interrupts', () => {
    const said = 'ダーシーはとても誇り高い人です。'
    expect(readerSpeech('ダーシーはとても誇り高い', said, 'ja')).toBeNull()
    expect(readerSpeech('ダーシーはとてもエリザベスは誰ですか', said, 'ja')).toBe('エリザベスは誰ですか')
  })

  it('splits at spaces when the language tag isn’t one the browser knows', () => {
    expect(readerSpeech('it is a truth', SAID, 'not a tag!')).toBeNull()
    expect(readerSpeech('it is wait who', SAID, 'not a tag!')).toBe('wait who')
  })

  it('is everything heard when nothing has been said yet', () => {
    expect(readerSpeech('Who is he', '', 'en')).toBe('Who is he')
  })
})
