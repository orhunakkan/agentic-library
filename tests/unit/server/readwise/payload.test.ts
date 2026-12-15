import { describe, expect, it } from 'vitest'
import { toReadwiseHighlight } from '~/server/readwise/payload'
import type { HighlightView } from '~/shared/highlights/group'

const ORIGIN = 'https://folio.example'
const ID = '0b9e2c1a-3f4d-4e5a-8b6c-7d8e9f0a1b2c'

const view = (patch: Partial<HighlightView> = {}): HighlightView => ({
  id: ID,
  color: 'yellow',
  style: 'fill',
  note: null,
  tags: [],
  text: 'It is a truth universally acknowledged.',
  status: 'ok',
  place: {
    chapterIndex: 0,
    chapterTitle: 'Chapter 1',
    chapter: 'chapter-1',
    page: 1,
    pageHref: '/books/pride-and-prejudice/chapter-1',
    href: `/books/pride-and-prejudice/chapter-1#highlight-${ID}`,
    label: 'p. 1',
    position: 4,
    start: 0,
    end: 39,
  },
  createdAt: '2026-11-30T10:00:00.000Z',
  updatedAt: '2026-12-01T11:00:00.000Z',
  ...patch,
})

const BOOK = { title: 'Pride and Prejudice', author: 'Jane Austen', articleUrl: null }

describe('toReadwiseHighlight', () => {
  it('sends the passage, the book, where it is in reading order, when it was made and its link in Folio', () => {
    expect(toReadwiseHighlight(view(), BOOK, ORIGIN)).toEqual({
      text: 'It is a truth universally acknowledged.',
      title: 'Pride and Prejudice',
      author: 'Jane Austen',
      category: 'books',
      source_type: 'folio',
      location: 5,
      location_type: 'order',
      highlighted_at: '2026-11-30T10:00:00.000Z',
      highlight_url: `${ORIGIN}/account/highlights/${ID}`,
    })
  })

  it('sends the note when there is one', () => {
    expect(toReadwiseHighlight(view({ note: 'Irony, from the first line.' }), BOOK, ORIGIN).note).toBe(
      'Irony, from the first line.',
    )
  })

  it('files an emailed newsletter under articles, without its mid: address as a source', () => {
    const newsletter = { title: 'Issue 42', author: 'The Weekly Read', articleUrl: 'mid:issue-42@weekly.example' }
    const sent = toReadwiseHighlight(view(), newsletter, ORIGIN)
    expect(sent.category).toBe('articles')
    expect(sent).not.toHaveProperty('source_url')
    const web = { ...newsletter, articleUrl: 'https://weekly.example/42' }
    expect(toReadwiseHighlight(view(), web, ORIGIN).source_url).toBe('https://weekly.example/42')
  })

  it('never sends the colour', () => {
    expect(Object.keys(toReadwiseHighlight(view({ color: 'pink' }), BOOK, ORIGIN))).not.toContain('color')
  })

  it('cuts the title to 511 characters and the author to 1,024, Readwise’s limits', () => {
    const long = { title: 't'.repeat(600), author: 'a'.repeat(1100), articleUrl: null }
    const highlight = toReadwiseHighlight(view(), long, ORIGIN)
    expect(highlight.title).toBe('t'.repeat(511))
    expect(highlight.author).toBe('a'.repeat(1024))
  })

  it('leaves out an empty author', () => {
    expect(toReadwiseHighlight(view(), { ...BOOK, author: '' }, ORIGIN)).not.toHaveProperty('author')
  })

  it('leaves out an empty title, as for a book Folio can no longer name', () => {
    expect(toReadwiseHighlight(view(), { ...BOOK, title: '' }, ORIGIN)).not.toHaveProperty('title')
  })

  it('files a saved article under articles, with its address', () => {
    const article = { title: 'On reading', author: 'A. Writer', articleUrl: 'https://blog.example/on-reading' }
    const highlight = toReadwiseHighlight(view(), article, ORIGIN)
    expect(highlight.category).toBe('articles')
    expect(highlight.source_url).toBe('https://blog.example/on-reading')
  })

  it('sends a highlight with no place without a location, so Readwise orders it itself', () => {
    const highlight = toReadwiseHighlight(view({ place: null, status: 'missing' }), BOOK, ORIGIN)
    expect(highlight).not.toHaveProperty('location')
    expect(highlight).not.toHaveProperty('location_type')
    expect(highlight.text).toBe('It is a truth universally acknowledged.')
    expect(highlight.highlight_url).toBe(`${ORIGIN}/account/highlights/${ID}`)
  })
})
