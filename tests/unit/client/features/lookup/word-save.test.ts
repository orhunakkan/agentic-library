import { describe, expect, it } from 'vitest'
import type { LookupTarget } from '~/client/features/lookup/lookup-answers'
import {
  isRemoved,
  type OpenCard,
  type Saved,
  saveAnswered,
  saveDue,
  savedFor,
  withState,
} from '~/client/features/lookup/word-save'
import type { WordAnswer } from '~/shared/lookup/contract'

const rect = {} as DOMRect
const target = (term: string): LookupTarget => ({
  kind: 'term',
  text: term,
  term,
  context: `A ${term} here.`,
  path: '/read/b/one/2',
  rect,
})
const HAUS = target('Haus')
const BAUM = target('Baum')
const POSITION = { chapter: 'one', page: 2 }
const FOUND: WordAnswer = {
  state: 'found',
  source: 'dictionary',
  term: 'Haus',
  language: 'de',
  languageName: 'German',
  otherLanguage: false,
  senses: [{ partOfSpeech: 'Noun', definitions: [{ text: 'House.' }] }],
  url: 'https://en.wiktionary.org/wiki/Haus',
}
const card = (over: Partial<OpenCard> = {}): OpenCard => ({
  book: 'b',
  target: HAUS,
  position: POSITION,
  saveWords: true,
  answer: { status: 'done', ok: true, value: FOUND },
  ...over,
})
const SAVED: Saved = { target: HAUS, state: 'saved', id: 'w1' }

describe('saveDue', () => {
  it('saves the open card’s word once its dictionary answer is found', () => {
    expect(saveDue(null, card())).toEqual({
      target: HAUS,
      word: {
        book: 'b',
        term: 'Haus',
        position: POSITION,
        sentence: 'A Haus here.',
        language: 'de',
        definition: 'Noun: House.',
      },
    })
  })

  it('saves again for a new card on the same word, but never twice for one card', () => {
    expect(saveDue({ target: BAUM, state: 'saved', id: 'w0' }, card())).not.toBeNull()
    expect(saveDue({ target: HAUS, state: 'saving' }, card())).toBeNull()
    expect(saveDue({ target: HAUS, state: 'failed' }, card())).toBeNull()
  })

  it('waits for a found answer, an open card, its page and saving on', () => {
    expect(saveDue(null, card({ target: null }))).toBeNull()
    expect(saveDue(null, card({ position: null }))).toBeNull()
    expect(saveDue(null, card({ saveWords: false }))).toBeNull()
    expect(saveDue(null, card({ answer: null }))).toBeNull()
    expect(saveDue(null, card({ answer: { status: 'loading' } }))).toBeNull()
    expect(saveDue(null, card({ answer: { status: 'done', ok: false, problem: 'busy' } }))).toBeNull()
    expect(saveDue(null, card({ answer: { status: 'done', ok: true, value: { state: 'not-found' } } }))).toBeNull()
  })
})

describe('saveAnswered', () => {
  it('keeps the word’s id when saved, and marks a refusal failed', () => {
    const saving = { target: HAUS, state: 'saving' } as const
    expect(saveAnswered(saving, HAUS, { ok: true, value: { word: { id: 'w1' } } })).toEqual(SAVED)
    expect(saveAnswered(saving, HAUS, { ok: false, problem: 'quota-book' })).toEqual({ target: HAUS, state: 'failed' })
  })

  it('ignores the answer for a card the reader has left', () => {
    const later = { target: BAUM, state: 'saving' } as const
    expect(saveAnswered(later, HAUS, { ok: true, value: { word: { id: 'w1' } } })).toBe(later)
    expect(saveAnswered(null, HAUS, { ok: false, problem: 'failed' })).toBeNull()
  })
})

describe('savedFor', () => {
  it('shows only a save that reached the reader’s words, for the card open now', () => {
    expect(savedFor(SAVED, HAUS)).toBe(SAVED)
    expect(savedFor(SAVED, BAUM)).toBeNull()
    expect(savedFor({ target: HAUS, state: 'saving' }, HAUS)).toBeNull()
    expect(savedFor(null, HAUS)).toBeNull()
  })
})

describe('withState and isRemoved', () => {
  it('moves the saved word on, unless the card moved to another save', () => {
    expect(withState(SAVED, SAVED, 'removing')).toEqual({ ...SAVED, state: 'removing' })
    const other = { target: BAUM, state: 'saving' } as const
    expect(withState(other, SAVED, 'removed')).toBe(other)
  })

  it('counts a word deleted now or already gone as removed', () => {
    expect(isRemoved({ ok: true, value: true })).toBe(true)
    expect(isRemoved({ ok: false, problem: 'not_found' })).toBe(true)
    expect(isRemoved({ ok: false, problem: 'failed' })).toBe(false)
  })
})
