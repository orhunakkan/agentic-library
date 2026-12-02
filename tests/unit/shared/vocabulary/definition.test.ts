import { describe, expect, it } from 'vitest'
import type { DictionaryEntry, Sense } from '~/shared/lookup/contract'
import { definitionText, entryLemma } from '~/shared/vocabulary/definition'
import { DEFINITION_MAX } from '~/shared/vocabulary/limits'

const entry = (senses: Sense[]): DictionaryEntry => ({
  state: 'found',
  source: 'dictionary',
  term: 'proud',
  language: 'en',
  languageName: 'English',
  otherLanguage: false,
  senses,
  url: 'https://en.wiktionary.org/wiki/proud',
})

const chars = (text: string) => [...text].length

describe('definitionText', () => {
  it('gives the first sense as its part of speech and first definition', () => {
    expect(definitionText(entry([{ partOfSpeech: 'Adjective', definitions: [{ text: 'Feeling pride.' }] }]))).toBe(
      'Adjective: Feeling pride.',
    )
  })

  it('adds the next definitions of a sense, then the next senses, in order', () => {
    const text = definitionText(
      entry([
        {
          partOfSpeech: 'Adjective',
          definitions: [{ text: 'Feeling pride.' }, { text: 'Arrogant.' }],
        },
        { partOfSpeech: 'Verb', definitions: [{ text: 'To swell.' }] },
      ]),
    )
    expect(text).toBe('Adjective: Feeling pride.; Arrogant. · Verb: To swell.')
  })

  it('stops at the first definition that would take it past 500 characters', () => {
    const long = 'x'.repeat(400)
    const text = definitionText(
      entry([
        { partOfSpeech: 'Noun', definitions: [{ text: long }, { text: 'z'.repeat(100) }] },
        { partOfSpeech: 'Verb', definitions: [{ text: 'Short.' }] },
      ]),
    )
    expect(text).toBe(`Noun: ${long}`)
  })

  it('fills up to exactly 500 characters, counted as characters, not UTF-16 units', () => {
    const first = '🙂'.repeat(200)
    const fits = '🙂'.repeat(DEFINITION_MAX - chars(`Noun: ${first}; `))
    const text = definitionText(entry([{ partOfSpeech: 'Noun', definitions: [{ text: first }, { text: fits }] }]))
    expect(chars(text)).toBe(DEFINITION_MAX)
  })

  it('cuts a first definition that alone is too long, with an ellipsis', () => {
    const text = definitionText(
      entry([{ partOfSpeech: 'A very long part of speech'.repeat(10), definitions: [{ text: 'y'.repeat(400) }] }]),
    )
    expect(chars(text)).toBe(DEFINITION_MAX)
    expect(text.endsWith('…')).toBe(true)
  })

  it('is empty for an entry with no definitions', () => {
    expect(definitionText(entry([]))).toBe('')
    expect(definitionText(entry([{ partOfSpeech: 'Noun', definitions: [] }]))).toBe('')
  })
})

describe('entryLemma', () => {
  it('is the first lemma an entry names that differs from its term', () => {
    expect(
      entryLemma(
        entry([
          { partOfSpeech: 'Adjective', definitions: [{ text: 'Proud.', lemma: 'Proud' }] },
          { partOfSpeech: 'Verb', definitions: [{ text: 'Plural of pride.', lemma: 'pride' }] },
        ]),
      ),
    ).toBe('pride')
  })

  it('is null when no definition names one', () => {
    expect(entryLemma(entry([{ partOfSpeech: 'Adjective', definitions: [{ text: 'Proud.' }] }]))).toBeNull()
  })
})
