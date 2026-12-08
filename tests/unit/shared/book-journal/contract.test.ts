import { describe, expect, it } from 'vitest'
import {
  bookNoteText,
  isEntryView,
  latestEntryDay,
  parseEntryChange,
  parseEntryCreate,
} from '~/shared/book-journal/contract'
import { BOOK_NOTE_MAX, ENTRY_MAX, QUESTION_MAX } from '~/shared/book-journal/limits'
import { privateBookSlug } from '~/shared/content/book-slug'

const NOW = new Date('2026-12-07T12:00:00Z')
const create = (value: unknown) => parseEntryCreate(value, NOW)
const change = (value: unknown) => parseEntryChange(value, NOW)

describe('parseEntryCreate', () => {
  it('takes a book and text alone, cleaning the text and keeping its line breaks', () => {
    expect(create({ book: 'the-prophet', text: '  Day 3:\r\nthe narrator lies.\u0000 ' })).toEqual({
      book: 'the-prophet',
      text: 'Day 3:\nthe narrator lies.',
    })
  })

  it('takes a private book, a day, and an answer from Ask with its question', () => {
    const book = privateBookSlug('6f1c0000-0000-4000-8000-000000000000')
    expect(create({ book, text: 'An answer', day: '2026-12-01', source: 'ask', question: ' Who\nspeaks? ' })).toEqual({
      book,
      text: 'An answer',
      day: '2026-12-01',
      source: 'ask',
      question: 'Who speaks?',
    })
    expect(create({ book, text: 'Mine', source: 'mine' })).toEqual({ book, text: 'Mine', source: 'mine' })
  })

  it('refuses a missing or bad book', () => {
    expect(create({ text: 'Hi' })).toBeNull()
    expect(create({ book: 'Not A Slug!', text: 'Hi' })).toBeNull()
    expect(create({ book: 42, text: 'Hi' })).toBeNull()
  })

  it('refuses text that is missing, empty once cleaned, not a string, or too long', () => {
    expect(create({ book: 'the-prophet' })).toBeNull()
    expect(create({ book: 'the-prophet', text: ' \n\t ' })).toBeNull()
    expect(create({ book: 'the-prophet', text: 7 })).toBeNull()
    expect(create({ book: 'the-prophet', text: '😀'.repeat(ENTRY_MAX) })).not.toBeNull()
    expect(create({ book: 'the-prophet', text: 'a'.repeat(ENTRY_MAX + 1) })).toBeNull()
  })

  it('refuses a day that isn’t a calendar date, and one after tomorrow, but takes tomorrow', () => {
    for (const day of ['2026-02-30', '2026-12-1', '07/12/2026', 20261201, null]) {
      expect(create({ book: 'the-prophet', text: 'Hi', day })).toBeNull()
    }
    expect(create({ book: 'the-prophet', text: 'Hi', day: '2026-12-08' })).toMatchObject({ day: '2026-12-08' })
    expect(create({ book: 'the-prophet', text: 'Hi', day: '2026-12-09' })).toBeNull()
  })

  it('refuses a question without source ask, and an empty or too long question', () => {
    expect(create({ book: 'the-prophet', text: 'Hi', question: 'Why?' })).toBeNull()
    expect(create({ book: 'the-prophet', text: 'Hi', source: 'mine', question: 'Why?' })).toBeNull()
    expect(create({ book: 'the-prophet', text: 'Hi', source: 'ask', question: '  ' })).toBeNull()
    expect(
      create({ book: 'the-prophet', text: 'Hi', source: 'ask', question: 'q'.repeat(QUESTION_MAX) }),
    ).not.toBeNull()
    expect(
      create({ book: 'the-prophet', text: 'Hi', source: 'ask', question: 'q'.repeat(QUESTION_MAX + 1) }),
    ).toBeNull()
    expect(create({ book: 'the-prophet', text: 'Hi', source: 'someone' })).toBeNull()
  })

  it('takes an ask entry with no question', () => {
    expect(create({ book: 'the-prophet', text: 'Hi', source: 'ask' })).toEqual({
      book: 'the-prophet',
      text: 'Hi',
      source: 'ask',
    })
  })

  it('refuses unknown keys and anything not an object', () => {
    expect(create({ book: 'the-prophet', text: 'Hi', id: 'mine' })).toBeNull()
    expect(create(['the-prophet', 'Hi'])).toBeNull()
    expect(create(null)).toBeNull()
  })
})

describe('parseEntryChange', () => {
  it('takes a new day, new text, or both', () => {
    expect(change({ day: '2026-11-30' })).toEqual({ day: '2026-11-30' })
    expect(change({ text: ' New\r\ntext ' })).toEqual({ text: 'New\ntext' })
    expect(change({ day: '2026-11-30', text: 'Both' })).toEqual({ day: '2026-11-30', text: 'Both' })
  })

  it('takes a delete alone', () => {
    expect(change({ delete: true })).toEqual({ delete: true })
    expect(change({ delete: true, text: 'Hi' })).toBeNull()
    expect(change({ delete: false })).toBeNull()
  })

  it('refuses nothing to change, a bad day or text, and unknown keys', () => {
    expect(change({})).toBeNull()
    expect(change({ day: '2026-12-09' })).toBeNull()
    expect(change({ text: '' })).toBeNull()
    expect(change({ text: 'a'.repeat(ENTRY_MAX + 1) })).toBeNull()
    expect(change({ text: 'Hi', source: 'ask' })).toBeNull()
    expect(change('delete')).toBeNull()
  })
})

describe('latestEntryDay', () => {
  it('is tomorrow in UTC, the furthest ahead any reader’s today can be', () => {
    expect(latestEntryDay(new Date('2026-12-31T23:59:00Z'))).toBe('2027-01-01')
    expect(latestEntryDay(new Date('2026-12-07T00:00:00Z'))).toBe('2026-12-08')
  })
})

describe('isEntryView', () => {
  const ENTRY = {
    id: 'e1',
    book: 'the-prophet',
    day: '2026-12-07',
    text: 'Hi',
    source: 'mine',
    question: null,
    createdAt: '2026-12-07T12:00:00.000Z',
    updatedAt: '2026-12-07T12:00:00.000Z',
  }

  it('takes an entry as the server sends it, with or without a question', () => {
    expect(isEntryView(ENTRY)).toBe(true)
    expect(isEntryView({ ...ENTRY, source: 'ask', question: 'Why?' })).toBe(true)
  })

  it('refuses a missing or mistyped field, an unknown source and a question that isn’t text', () => {
    expect(isEntryView({ ...ENTRY, id: undefined })).toBe(false)
    expect(isEntryView({ ...ENTRY, updatedAt: 0 })).toBe(false)
    expect(isEntryView({ ...ENTRY, source: 'someone' })).toBe(false)
    expect(isEntryView({ ...ENTRY, question: 7 })).toBe(false)
    expect(isEntryView([ENTRY])).toBe(false)
  })
})

describe('bookNoteText', () => {
  it('cleans a note and keeps its line breaks', () => {
    expect(bookNoteText('  First line\r\nsecond\u0000 line  ')).toBe('First line\nsecond line')
  })

  it('is empty for a blank note, which deletes it, and null past the limit counted in characters', () => {
    expect(bookNoteText(' \n ')).toBe('')
    expect(bookNoteText('😀'.repeat(BOOK_NOTE_MAX))).toBe('😀'.repeat(BOOK_NOTE_MAX))
    expect(bookNoteText('a'.repeat(BOOK_NOTE_MAX + 1))).toBeNull()
  })
})
