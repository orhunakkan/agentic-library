import { describe, expect, it } from 'vitest'
import { BOOK_CHARS, type BookFacts, digestText, HIGHLIGHT_CHARS, highlightDigest } from '~/server/organise/digest'

const BOOK: BookFacts = {
  title: 'Tea & <Trade>',
  by: { author: 'Ada' },
  language: 'en',
  description: 'How tea came by sea.',
  summary: null,
  chapterTitles: ['Preface', 'Ships'],
  chapters: [['Thanks to all.'], ['Tea came by sea.', 'x'.repeat(2_000)]],
}
const line = (digest: string, label: string) =>
  digest
    .split('\n')
    .find((one) => one.startsWith(`${label}: `))
    ?.slice(label.length + 2)

describe('digestText', () => {
  it('gives the title, author, language, description and chapter titles, escaped', () => {
    const digest = digestText({ ...BOOK, chapters: [] })
    expect(digest).toBe(
      [
        'Title: Tea &amp; &lt;Trade&gt;',
        'Author: Ada',
        'Language: en',
        'Description: How tea came by sea.',
        'Chapters: Preface; Ships',
      ].join('\n'),
    )
  })

  it('opens with the first chapter of 2,000 characters, past the front matter', () => {
    const opening = digestText(BOOK).split('Opening: ')[1] ?? ''
    expect(opening).toMatch(/^Tea came by sea\.\n\nx+…$/)
    expect(opening.length).toBeLessThanOrEqual(1_000)
  })

  it('opens with the first chapter when none is that long, and reads no further than it must', () => {
    expect(digestText({ ...BOOK, chapters: [['Once.'], ['Twice.']] })).toContain('Opening: Once.')
    let read = 0
    const chapters = {
      *[Symbol.iterator]() {
        for (const blocks of [['Short.'], ['y'.repeat(2_000)], ['never read']]) {
          read++
          yield blocks
        }
      },
    }
    digestText({ ...BOOK, chapters })
    expect(read).toBe(2)
  })

  it('sends an article’s summary in place of its description, chapters and opening, and its site', () => {
    const digest = digestText({ ...BOOK, by: { site: 'news.test' }, summary: 'It says tea was dear.' })
    expect(digest).toBe('Title: Tea &amp; &lt;Trade&gt;\nSite: news.test\nLanguage: en\nSummary: It says tea was dear.')
  })

  it('cuts every part, so even a book of nothing but & stays within its limit once escaped', () => {
    const long = '&'.repeat(5_000)
    const facts = { ...BOOK, title: long, by: { author: long }, description: long, chapterTitles: [long, long] }
    const digest = digestText({ ...facts, chapters: [[long]] })
    expect(digest.length).toBeLessThanOrEqual(BOOK_CHARS)
    expect(line(digest, 'Description')?.length).toBeLessThanOrEqual(801)
    expect(line(digest, 'Chapters')?.length).toBeLessThanOrEqual(701)
    expect(digestText({ ...facts, summary: long }).length).toBeLessThanOrEqual(BOOK_CHARS)
  })

  it('leaves out what a book doesn’t have', () => {
    expect(digestText({ ...BOOK, by: { author: '' }, description: null, chapterTitles: [], chapters: [[]] })).toBe(
      'Title: Tea &amp; &lt;Trade&gt;\nLanguage: en',
    )
  })
})

describe('highlightDigest', () => {
  const HIGHLIGHT = { quote: 'It is a <truth>', note: 'Irony', bookTitle: 'Pride', bookAuthor: 'Austen' }

  it('gives the passage, the note and the book, escaped', () => {
    expect(highlightDigest(HIGHLIGHT)).toBe('Passage: It is a &lt;truth&gt;\nNote: Irony\nBook: Pride, by Austen')
  })

  it('leaves out a note it has none of, and a book no longer in the library', () => {
    expect(highlightDigest({ ...HIGHLIGHT, note: null, bookTitle: null, bookAuthor: null })).toBe(
      'Passage: It is a &lt;truth&gt;',
    )
    expect(highlightDigest({ ...HIGHLIGHT, note: null, bookAuthor: '' })).toContain('\nBook: Pride')
  })

  it('cuts the passage, the note and the book to stay within its limit', () => {
    const long = '<'.repeat(3_000)
    const digest = highlightDigest({ quote: long, note: long, bookTitle: long, bookAuthor: long })
    expect(digest.length).toBeLessThanOrEqual(HIGHLIGHT_CHARS)
    expect(line(digest, 'Passage')?.length).toBeGreaterThan(590)
    expect(line(digest, 'Note')?.length).toBeGreaterThan(290)
    expect(digest).toContain('\nBook: &lt;')
  })
})
