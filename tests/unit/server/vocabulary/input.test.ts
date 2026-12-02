import { describe, expect, it } from 'vitest'
import { parseSaveWord, parseWordChange } from '~/server/vocabulary/input'
import { privateBookSlug } from '~/shared/content/book-slug'

const base = {
  book: 'pride-and-prejudice',
  term: 'proud',
  position: { chapter: 'chapter-3', page: 2 },
  sentence: 'He was the proudest, most disagreeable man in the world.',
  lemma: 'pride',
  language: 'en',
  definition: 'Adjective: Feeling pride.',
}

describe('parseSaveWord', () => {
  it('accepts a word on a catalogue or a private book, by chapter page or printed page', () => {
    expect(parseSaveWord(base)).toEqual(base)
    const slug = privateBookSlug('7f9c2ba4-e88f-4c1c-9a3d-2b8b6c0f1a2e')
    expect(parseSaveWord({ ...base, book: slug })?.book).toBe(slug)
    expect(parseSaveWord({ ...base, position: { printedPage: 12 } })?.position).toEqual({ printedPage: 12 })
  })

  it('takes the sentence and the lemma as optional, null when left out or blank', () => {
    const { sentence: _sentence, lemma: _lemma, ...bare } = base
    expect(parseSaveWord(bare)).toEqual({ ...bare, sentence: null, lemma: null })
    expect(parseSaveWord({ ...base, sentence: '   ' })?.sentence).toBeNull()
  })

  it('normalises the term and lemma as a lookup does, and cleans the text', () => {
    const word = parseSaveWord({
      ...base,
      term: '  “Proud,”  ',
      lemma: 'pride.',
      sentence: '  He  was\u0007 proud.\n ',
      definition: ' Adjective:\tFeeling  pride. ',
    })
    expect(word).toMatchObject({
      term: 'Proud',
      lemma: 'pride',
      sentence: 'He was proud.',
      definition: 'Adjective: Feeling pride.',
    })
  })

  it('takes a Wiktionary language code', () => {
    expect(parseSaveWord({ ...base, language: 'grc' })?.language).toBe('grc')
    expect(parseSaveWord({ ...base, language: 'zh-min-nan' })?.language).toBe('zh-min-nan')
  })

  it('counts the limits in characters: a term of 60, a sentence of 1,000 and a definition of 500', () => {
    expect(parseSaveWord({ ...base, term: 'é'.repeat(60), lemma: 'é'.repeat(60) })).not.toBeNull()
    expect(parseSaveWord({ ...base, sentence: '🙂'.repeat(1_000), definition: '🙂'.repeat(500) })).not.toBeNull()
    expect(parseSaveWord({ ...base, term: 'é'.repeat(61) })).toBeNull()
    expect(parseSaveWord({ ...base, lemma: 'é'.repeat(61) })).toBeNull()
    expect(parseSaveWord({ ...base, sentence: 'x'.repeat(1_001) })).toBeNull()
    expect(parseSaveWord({ ...base, definition: 'x'.repeat(501) })).toBeNull()
  })

  it('refuses anything else', () => {
    for (const bad of [
      null,
      [],
      'proud',
      { ...base, extra: 1 },
      { ...base, book: 'Not a slug' },
      { ...base, book: 'u-not-a-uuid' },
      { ...base, term: '' },
      { ...base, term: '42' },
      { ...base, term: 'four words in it' },
      { ...base, term: 7 },
      { ...base, lemma: '...' },
      { ...base, lemma: 3 },
      { ...base, sentence: 9 },
      { ...base, language: '' },
      { ...base, language: 'english' },
      { ...base, language: 'en_GB' },
      { ...base, language: `en${'-abcdefgh'.repeat(4)}` },
      { ...base, definition: '' },
      { ...base, definition: '  ' },
      { ...base, definition: null },
      { ...base, position: { chapter: 'chapter-3' } },
      { ...base, position: { chapter: 'chapter-3', page: 0 } },
      { book: base.book, term: base.term, position: base.position, language: base.language },
    ]) {
      expect(parseSaveWord(bad), JSON.stringify(bad)).toBeNull()
    }
  })
})

describe('parseWordChange', () => {
  it('takes a delete or a card, exactly', () => {
    expect(parseWordChange({ delete: true })).toEqual({ delete: true })
    expect(parseWordChange({ card: true })).toEqual({ card: true })
    for (const bad of [
      null,
      {},
      [],
      { delete: false },
      { card: 'yes' },
      { delete: true, card: true },
      { review: 'good' },
    ]) {
      expect(parseWordChange(bad), JSON.stringify(bad)).toBeNull()
    }
  })
})
