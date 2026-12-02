import { describe, expect, it } from 'vitest'
import { refFor } from '~/server/books/ref'
import type { WordRow } from '~/server/vocabulary/store'
import { toWordView } from '~/server/vocabulary/view'
import type { BookPage } from '~/shared/highlights/page-text'

const page = (over: Partial<BookPage>): BookPage => ({
  chapterIndex: 0,
  chapterTitle: 'One',
  chapterSlug: 'one',
  page: 1,
  href: '/read/b/one',
  label: 'Ch. 1 · p. 1',
  text: '',
  ...over,
})
const row: WordRow = {
  id: 'w1',
  book: refFor('b'),
  chapter: 'one',
  page: 2,
  term: 'proud',
  lemma: null,
  language: 'en',
  sentence: 'He was proud.',
  definition: 'Adjective: Feeling pride.',
  cardId: null,
  lookups: 3,
  createdAt: new Date('2026-11-09T10:00:00Z'),
  lastLookedUpAt: new Date('2026-11-12T10:00:00Z'),
}

describe('toWordView', () => {
  it('links the source from the book’s current pages, and leaves out the book and the last lookup', () => {
    const pages = [page({}), page({ page: 2, href: '/read/b/one/2', label: 'Ch. 1 · p. 2' })]
    expect(toWordView(row, pages)).toEqual({
      id: 'w1',
      term: 'proud',
      lemma: null,
      language: 'en',
      sentence: 'He was proud.',
      definition: 'Adjective: Feeling pride.',
      source: { pageHref: '/read/b/one/2', label: 'Ch. 1 · p. 2' },
      cardId: null,
      lookups: 3,
      createdAt: '2026-11-09T10:00:00.000Z',
    })
  })

  it('is null for a page or a book that is gone', () => {
    expect(toWordView(row, [page({})]).source).toBeNull()
    expect(toWordView(row, null).source).toBeNull()
  })
})
