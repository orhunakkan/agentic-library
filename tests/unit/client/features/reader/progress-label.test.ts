import { describe, expect, it } from 'vitest'
import { nextProgress, progressLabel } from '~/client/features/reader/progress-label'
import { buildReaderView, type ReaderView } from '~/shared/content/reader-view'
import type { ChapterBook } from '~/shared/content/schema'
import { metaFor } from '../../../../fixtures/books'
import { fixtureCatalog } from '../../../../fixtures/catalog'

/** Three chapters of 4, 2 and 3 pages, 9 in all, whose words the context gives. */
const book: ChapterBook = {
  kind: 'chapter',
  slug: 'essays',
  chapters: [
    { id: 'ch_1', slug: 'one', title: 'One', pages: Array(4).fill('') },
    { id: 'ch_2', slug: 'two', title: 'Two', pages: Array(2).fill('') },
    { id: 'ch_3', slug: 'three', title: 'Three', pages: Array(3).fill('') },
  ],
}
const pageWords = [
  [1000, 1000, 1000, 1000],
  [2000, 2000],
  [460, 460, 100],
]

function viewAt(chapter: string, n?: string): ReaderView {
  const view = buildReaderView({ meta: metaFor('essays'), catalog: fixtureCatalog, pageWords }, book, chapter, n)
  if (!view) throw new Error(`no page ${chapter} ${n}`)
  return view
}

describe('progressLabel', () => {
  it('shows the page in the chapter', () => {
    expect(progressLabel(viewAt('one', '2'), 'page', 230)).toEqual({ text: 'Chapter 1 · Page 2 of 4', wide: null })
  })

  it('shows the percentage the progress bar shows, rounded down, and 100% on the last page', () => {
    expect(progressLabel(viewAt('one', '2'), 'percent', 230)).toEqual({ text: 'Chapter 1 · 22%', wide: null })
    expect(progressLabel(viewAt('three', '2'), 'percent', 230)).toEqual({ text: 'Chapter 3 · 88%', wide: null })
    expect(progressLabel(viewAt('three', '3'), 'percent', 230)).toEqual({ text: 'Chapter 3 · 100%', wide: null })
  })

  it('shows the minutes left in the chapter, and wide the book’s, each rounded up', () => {
    expect(progressLabel(viewAt('one', '2'), 'time', 230)).toEqual({
      text: 'Chapter 1 · 14 min left in chapter',
      wide: '35 min left in book',
    })
    expect(progressLabel(viewAt('one', '2'), 'time', 1000)).toEqual({
      text: 'Chapter 1 · 3 min left in chapter',
      wide: '9 min left in book',
    })
  })

  it('shows hours as the reading stats do', () => {
    expect(progressLabel(viewAt('one'), 'time', 100).wide).toBe('1 h 31 min left in book')
    expect(progressLabel(viewAt('two'), 'time', 50.5).wide).toBe('1 h 40 min left in book')
    expect(progressLabel(viewAt('two'), 'time', 40.4).wide).toBe('2 h 5 min left in book')
    expect(progressLabel(viewAt('two'), 'time', 41.9).wide).toBe('2 h left in book')
  })

  it('says under a minute when less than a minute is left', () => {
    expect(progressLabel(viewAt('one', '4'), 'time', 2500)).toEqual({
      text: 'Chapter 1 · under a minute left in chapter',
      wide: '3 min left in book',
    })
  })

  it('gives only the book’s time in its last chapter', () => {
    expect(progressLabel(viewAt('three'), 'time', 230)).toEqual({ text: 'Chapter 3 · 5 min left in book', wide: null })
    expect(progressLabel(viewAt('three', '3'), 'time', 230)).toEqual({
      text: 'Chapter 3 · under a minute left in book',
      wide: null,
    })
  })

  it('shows the page until the reading speed is known', () => {
    expect(progressLabel(viewAt('one', '2'), 'time', null)).toEqual({ text: 'Chapter 1 · Page 2 of 4', wide: null })
    expect(progressLabel(viewAt('one', '2'), 'percent', null)).toEqual({ text: 'Chapter 1 · 22%', wide: null })
  })
})

describe('nextProgress', () => {
  it('goes from the page to the percentage to the time left and back', () => {
    expect(nextProgress('page')).toBe('percent')
    expect(nextProgress('percent')).toBe('time')
    expect(nextProgress('time')).toBe('page')
  })
})
