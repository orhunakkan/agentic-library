import { describe, expect, it } from 'vitest'
import { parseCardChange, parseNewCard } from '~/server/flashcards/input'
import { citationMarker } from '~/shared/ask/events'
import { privateBookSlug } from '~/shared/content/book-slug'

const base = {
  book: 'pride-and-prejudice',
  front: 'Who is Mr. Darcy?',
  back: 'A rich, proud gentleman.',
  position: { chapter: 'chapter-3', page: 2 },
  origin: 'flashcards',
}

describe('parseNewCard', () => {
  it('accepts a card from a set of flashcards or a quiz, on a catalogue or a private book', () => {
    expect(parseNewCard(base)).toEqual(base)
    expect(parseNewCard({ ...base, origin: 'quiz' })?.origin).toBe('quiz')
    const slug = privateBookSlug('7f9c2ba4-e88f-4c1c-9a3d-2b8b6c0f1a2e')
    expect(parseNewCard({ ...base, book: slug })?.book).toBe(slug)
    expect(parseNewCard({ ...base, position: { printedPage: 12 } })?.position).toEqual({ printedPage: 12 })
  })

  it('cleans the text and takes out citation markers', () => {
    const card = parseNewCard({
      ...base,
      front: '  Who\u0007 is he?  ',
      back: `Proud.${citationMarker(0)}${citationMarker(1)}`,
    })
    expect(card).toMatchObject({ front: 'Who is he?', back: 'Proud.' })
  })

  it('counts the limits in characters: a front of 200 and a back of 500', () => {
    expect(parseNewCard({ ...base, front: '🙂'.repeat(200), back: '🙂'.repeat(500) })).not.toBeNull()
    expect(parseNewCard({ ...base, front: 'x'.repeat(201) })).toBeNull()
    expect(parseNewCard({ ...base, back: 'x'.repeat(501) })).toBeNull()
  })

  it('refuses anything else', () => {
    for (const bad of [
      null,
      [],
      'card',
      { ...base, extra: 1 },
      { ...base, book: 'Not a slug' },
      { ...base, book: 'u-not-a-uuid' },
      { ...base, front: '' },
      { ...base, front: '   ' },
      { ...base, back: citationMarker(0) },
      { ...base, front: 7 },
      { ...base, back: null },
      { ...base, position: { chapter: 'chapter-3' } },
      { ...base, position: { chapter: 'chapter-3', page: 0 } },
      { ...base, origin: 'typed' },
      { book: base.book, front: base.front, back: base.back, position: base.position },
    ]) {
      expect(parseNewCard(bad), JSON.stringify(bad)).toBeNull()
    }
  })
})

describe('parseNewCard, a card made from a highlight', () => {
  it('takes it at the highlight’s page, and needs that page', () => {
    expect(parseNewCard({ ...base, origin: 'highlight' })).toEqual({ ...base, origin: 'highlight' })
    expect(parseNewCard({ ...base, origin: 'highlight', position: undefined })).toBeNull()
  })
})

describe('parseNewCard, a card made from a handwritten note', () => {
  it('takes it at the note’s place in its book, and needs that place', () => {
    expect(parseNewCard({ ...base, origin: 'note' })).toEqual({ ...base, origin: 'note' })
    expect(parseNewCard({ ...base, origin: 'note', position: undefined })).toBeNull()
  })
})

describe('parseNewCard, a card written by hand', () => {
  const manual = { book: base.book, front: base.front, back: base.back, origin: 'manual' }

  it('takes a card with no page when it was written by hand', () => {
    expect(parseNewCard(manual)).toEqual({ ...manual, position: null })
  })

  it('takes a card written by hand at a page, as the reader saves it', () => {
    expect(parseNewCard({ ...manual, position: base.position })).toEqual({ ...manual, position: base.position })
  })

  it('needs the page for any other origin, and a good page when one is given', () => {
    for (const origin of ['quiz', 'flashcards', 'vocabulary']) {
      expect(parseNewCard({ ...manual, origin }), origin).toBeNull()
    }
    expect(parseNewCard({ ...manual, position: null })).toBeNull()
    expect(parseNewCard({ ...manual, position: { chapter: 'chapter-3' } })).toBeNull()
  })
})

describe('parseCardChange', () => {
  it('takes a review graded Again, Hard, Good or Easy, or a delete, exactly', () => {
    for (const review of ['again', 'hard', 'good', 'easy']) {
      expect(parseCardChange({ review })).toEqual({ review })
    }
    expect(parseCardChange({ delete: true })).toEqual({ delete: true })
    for (const bad of [
      null,
      {},
      { review: 'perfect' },
      { review: 'Good' },
      { review: 3 },
      { review: 'good', box: 5 },
      { delete: false },
      { delete: 'yes' },
      { delete: true, review: 'good' },
      { intent: 'delete' },
    ]) {
      expect(parseCardChange(bad), JSON.stringify(bad)).toBeNull()
    }
  })
})

describe('parseCardChange, an edit', () => {
  it('takes a new front and back, cleaned and without citation markers', () => {
    expect(parseCardChange({ edit: { front: '  Who is he? ', back: `Proud.${citationMarker(0)}` } })).toEqual({
      edit: { front: 'Who is he?', back: 'Proud.' },
    })
  })

  it('counts the limits in characters: a front of 200 and a back of 500', () => {
    expect(parseCardChange({ edit: { front: '🙂'.repeat(200), back: '🙂'.repeat(500) } })).not.toBeNull()
    expect(parseCardChange({ edit: { front: 'x'.repeat(201), back: 'b' } })).toBeNull()
    expect(parseCardChange({ edit: { front: 'f', back: 'x'.repeat(501) } })).toBeNull()
  })

  it('refuses an edit without both sides, or with anything else', () => {
    for (const bad of [
      { edit: null },
      { edit: 'Who?' },
      { edit: { front: 'Who?' } },
      { edit: { back: 'Him.' } },
      { edit: { front: '', back: 'Him.' } },
      { edit: { front: 'Who?', back: '   ' } },
      { edit: { front: 'Who?', back: 'Him.', box: 2 } },
      { edit: { front: 'Who?', back: 'Him.' }, review: 'good' },
    ]) {
      expect(parseCardChange(bad), JSON.stringify(bad)).toBeNull()
    }
  })
})
