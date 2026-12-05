import { describe, expect, it } from 'vitest'
import { ESTIMATED_PAGE_WORDS, fitPageWords, pageWords, wordsLeft } from '~/shared/content/page-words'
import type { ChapterBook, PagedBook } from '~/shared/content/schema'
import { countWords } from '~/shared/import/render'
import { pagedFixture } from '../../../fixtures/books'

const chapterBook: ChapterBook = {
  kind: 'chapter',
  slug: 'essays',
  chapters: [
    { id: 'ch_1', slug: 'one', title: 'One', pages: ['<p>Three short words</p>', '<p>Two <em>more</em></p>'] },
    { id: 'ch_2', slug: 'two', title: 'Two', pages: ['<p>It’s well-known that one, two and three.</p>'] },
  ],
}

describe('pageWords', () => {
  it('counts each page of a chapter book as the import does', () => {
    expect(pageWords(chapterBook)).toEqual([[3, 2], [countWords('<p>It’s well-known that one, two and three.</p>')]])
    expect(pageWords(chapterBook)[1]).toEqual([7])
  })

  it('groups a paged book’s pages by chapter and counts each block of a page apart', () => {
    const paged: PagedBook = {
      ...pagedFixture,
      pages: pagedFixture.pages.map((page) =>
        page.pageNumber === 10
          ? {
              ...page,
              blocks: [
                ...page.blocks,
                { id: 'b_10_2', type: 'paragraph', alignment: 'justify', content: [{ type: 'text', text: 'Next' }] },
              ],
            }
          : page,
      ),
    }
    expect(pageWords(paged)).toEqual([
      [2, 2],
      [2, 3, 2],
    ])
  })

  it('counts a missing printed page as no words', () => {
    const paged: PagedBook = { ...pagedFixture, pages: pagedFixture.pages.filter((p) => p.pageNumber !== 8) }
    expect(pageWords(paged)).toEqual([
      [2, 0],
      [2, 2, 2],
    ])
  })

  it('counts a content object once', () => {
    const book: ChapterBook = { ...chapterBook }
    expect(pageWords(book)).toBe(pageWords(book))
    expect(pageWords({ ...book })).not.toBe(pageWords(book))
  })
})

describe('fitPageWords', () => {
  it('keeps the counts of a chapter whose length matches its pages', () => {
    const words = [[3, 2], [7]]
    expect(fitPageWords(words, [2, 1])).toEqual([[3, 2], [7]])
  })

  it('estimates a chapter whose counts are missing or of the wrong length', () => {
    expect(fitPageWords([null, [1, 2]], [2, 3])).toEqual([
      [ESTIMATED_PAGE_WORDS, ESTIMATED_PAGE_WORDS],
      [ESTIMATED_PAGE_WORDS, ESTIMATED_PAGE_WORDS, ESTIMATED_PAGE_WORDS],
    ])
    expect(fitPageWords([[4]], [1, 2])).toEqual([[4], [ESTIMATED_PAGE_WORDS, ESTIMATED_PAGE_WORDS]])
  })
})

describe('wordsLeft', () => {
  const words = [
    [100, 200, 50],
    [300, 10],
  ]

  it('counts from the first page of the book', () => {
    expect(wordsLeft(words, 0, 0)).toEqual({ page: 100, chapter: 350, book: 660 })
  })

  it('counts the last page of a chapter as the chapter left', () => {
    expect(wordsLeft(words, 0, 2)).toEqual({ page: 50, chapter: 50, book: 360 })
  })

  it('counts from the first page of the next chapter', () => {
    expect(wordsLeft(words, 1, 0)).toEqual({ page: 300, chapter: 310, book: 310 })
  })

  it('counts the last page of the book as all that is left', () => {
    expect(wordsLeft(words, 1, 1)).toEqual({ page: 10, chapter: 10, book: 10 })
  })

  it('gives no words for a place outside the counts', () => {
    expect(wordsLeft(words, 2, 0)).toEqual({ page: 0, chapter: 0, book: 0 })
  })
})
