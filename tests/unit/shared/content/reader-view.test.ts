import { describe, expect, it } from 'vitest'
import { ESTIMATED_PAGE_WORDS } from '~/shared/content/page-words'
import { buildReaderView, firstReadingHref, labelOf, positionOf } from '~/shared/content/reader-view'
import type { ChapterBook } from '~/shared/content/schema'
import { chapterFixture, metaFor, pagedFixture } from '../../../fixtures/books'
import { fixtureCatalog } from '../../../fixtures/catalog'

const readerContext = (slug: string) => ({ meta: metaFor(slug), catalog: fixtureCatalog })

describe('positionOf and labelOf', () => {
  it('give a chapter page as the endpoints take it and as the chips say it', () => {
    const view = buildReaderView(readerContext('essays'), chapterFixture, 'history', '3')
    if (!view) throw new Error('no view')
    expect(positionOf(view)).toEqual({ chapter: 'history', page: 3 })
    expect(labelOf(view)).toBe('Ch. 1 · p. 3')
  })

  it('give a paged book’s printed page', () => {
    const view = buildReaderView(readerContext('confessions'), pagedFixture, '10')
    if (!view) throw new Error('no view')
    expect(positionOf(view)).toEqual({ printedPage: 10 })
    expect(labelOf(view)).toBe('p. 10')
  })
})

describe('buildReaderView — paged books', () => {
  it('returns null for a page outside the book', () => {
    expect(buildReaderView(readerContext('confessions'), pagedFixture, '6')).toBeNull()
    expect(buildReaderView(readerContext('confessions'), pagedFixture, '12')).toBeNull()
    expect(buildReaderView(readerContext('confessions'), pagedFixture, 'intro')).toBeNull()
  })

  it('locates the chapter and marks the chapter-start page', () => {
    const view = buildReaderView(readerContext('confessions'), pagedFixture, '9')
    expect(view?.chapterIndex).toBe(1)
    expect(view?.isChapterStart).toBe(true)
    expect(buildReaderView(readerContext('confessions'), pagedFixture, '10')?.isChapterStart).toBe(false)
  })

  it('highlights sub-sections that start on the page and adds them to the breadcrumbs and title', () => {
    const view = buildReaderView(readerContext('confessions'), pagedFixture, '10')
    expect(view?.toc[1]?.children.map((c) => c.onPage)).toEqual([true, false])
    expect(view?.breadcrumbs).toEqual(['The Confessions of Al Ghazzali', 'The Search', 'Doubt'])
    expect(view?.documentTitle).toBe('The Confessions of Al Ghazzali › The Search › Doubt | The Inner Path')
  })

  it('links TOC entries to printed pages', () => {
    const view = buildReaderView(readerContext('confessions'), pagedFixture, '7')
    expect(view?.toc.map((c) => c.href)).toEqual(['/read/confessions/7', '/read/confessions/9'])
    expect(view?.toc[1]?.children[1]?.href).toBe('/read/confessions/11')
  })

  it('computes navigation over printed pages', () => {
    const view = buildReaderView(readerContext('confessions'), pagedFixture, '8')
    expect(view?.nav.next).toEqual({ kind: 'chapter', href: '/read/confessions/9', title: 'The Search' })
    expect(view?.nav.progress).toEqual({ position: 2, total: 5 })
  })
})

describe('buildReaderView — chapter books', () => {
  it('serves the first screen page without a suffix and later ones with it', () => {
    expect(buildReaderView(readerContext('essays'), chapterFixture, 'history')?.page).toEqual({
      kind: 'chapter',
      html: '<p>h1</p>',
    })
    expect(buildReaderView(readerContext('essays'), chapterFixture, 'history', '3')?.page).toEqual({
      kind: 'chapter',
      html: '<p>h3</p>',
    })
  })

  it('rejects unknown chapters, out-of-range pages and an explicit "/1"', () => {
    expect(buildReaderView(readerContext('essays'), chapterFixture, 'nope')).toBeNull()
    expect(buildReaderView(readerContext('essays'), chapterFixture, 'history', '4')).toBeNull()
    expect(buildReaderView(readerContext('essays'), chapterFixture, 'history', '1')).toBeNull()
  })

  it('uses "<Chapter> | <site>" as the document title', () => {
    expect(buildReaderView(readerContext('essays'), chapterFixture, 'self-reliance')?.documentTitle).toBe(
      'Self-Reliance | Folio',
    )
  })

  it('gives a link to a chapter by its place that chapter’s address, and a place past the last chapter none', () => {
    const linked: ChapterBook = {
      ...chapterFixture,
      chapters: [
        {
          id: 'ch_1',
          slug: 'history',
          title: 'History',
          pages: ['<p>See <a data-chapter="2"><em>Self</em>-Reliance</a> and <a data-chapter="3">more</a>.</p>'],
        },
        { id: 'ch_2', slug: 'self-reliance', title: 'Self-Reliance', pages: ['<p><a data-chapter="1">Back</a></p>'] },
      ],
    }
    expect(buildReaderView(readerContext('essays'), linked, 'history')?.page).toEqual({
      kind: 'chapter',
      html: '<p>See <a data-chapter="2" href="/read/essays/self-reliance"><em>Self</em>-Reliance</a> and <a data-chapter="3">more</a>.</p>',
    })
    expect(buildReaderView(readerContext('essays'), linked, 'self-reliance')?.page).toEqual({
      kind: 'chapter',
      html: '<p><a data-chapter="1" href="/read/essays/history">Back</a></p>',
    })
  })

  it('computes chapter-relative status', () => {
    const view = buildReaderView(readerContext('essays'), chapterFixture, 'history', '2')
    expect(view?.nav.status).toEqual({ chapterNumber: 1, page: 2, pageCount: 3 })
    expect(view?.canonicalPath).toBe('/read/essays/history/2')
  })
})

describe('buildReaderView — the book’s cover', () => {
  it('gives the catalogue image and its address, or the generated cover', () => {
    const own = buildReaderView(readerContext('representative-men'), chapterFixture, 'history')?.book
    expect(own).toMatchObject({
      coverUrl: '/covers/representative-men-abcdef12.jpg',
      image: { src: '/covers/representative-men-abcdef12.jpg', width: 600, height: 900 },
    })
    expect(buildReaderView(readerContext('essays'), chapterFixture, 'history')?.book).toMatchObject({
      coverUrl: '/covers/essays.svg',
      image: null,
    })
  })

  it('takes the cover the context names instead, as private books do', () => {
    const view = buildReaderView(
      { ...readerContext('representative-men'), coverUrl: 'data:x', image: null },
      chapterFixture,
      'history',
    )
    expect(view?.book).toMatchObject({ coverUrl: 'data:x', image: null })
  })
})

describe('buildReaderView — the book’s direction', () => {
  it('follows a catalogue book’s language', () => {
    expect(buildReaderView(readerContext('essays'), chapterFixture, 'history')?.book.direction).toBe('ltr')
    const arabic = { ...readerContext('essays'), meta: { ...metaFor('essays'), language: 'ar' } }
    expect(buildReaderView(arabic, chapterFixture, 'history')?.book.direction).toBe('rtl')
  })

  it('takes the book’s chosen direction over its language', () => {
    const chosen = {
      ...readerContext('essays'),
      meta: { ...metaFor('essays'), language: 'ar', textDirection: 'ltr' as const },
    }
    expect(buildReaderView(chosen, chapterFixture, 'history')?.book.direction).toBe('ltr')
    const hebrew = { ...readerContext('essays'), meta: { ...metaFor('essays'), textDirection: 'rtl' as const } }
    expect(buildReaderView(hebrew, chapterFixture, 'history')?.book.direction).toBe('rtl')
  })

  it('says whether the book is vertical, when its direction is ltr, as its lines start at the top', () => {
    expect(buildReaderView(readerContext('essays'), chapterFixture, 'history')?.book.vertical).toBe(false)
    const vertical = {
      ...readerContext('essays'),
      meta: { ...metaFor('essays'), language: 'ar', vertical: true as const },
    }
    expect(buildReaderView(vertical, chapterFixture, 'history')?.book).toMatchObject({
      vertical: true,
      direction: 'ltr',
    })
  })
})

describe('firstReadingHref', () => {
  it('opens paged books at the first chapter’s start page and chapter books at the first chapter', () => {
    expect(firstReadingHref(pagedFixture)).toBe('/read/confessions/7')
    expect(firstReadingHref(chapterFixture)).toBe('/read/essays/history')
  })
})

describe('buildReaderView — words left', () => {
  it('counts a chapter book’s words from this page', () => {
    const view = buildReaderView(readerContext('essays'), chapterFixture, 'history', '2')
    expect(view?.words).toEqual({ page: 1, chapter: 2, book: 3 })
  })

  it('counts a paged book’s words from this printed page', () => {
    const view = buildReaderView(readerContext('confessions'), pagedFixture, '10')
    expect(view?.words).toEqual({ page: 2, chapter: 4, book: 4 })
  })

  it('takes the context’s counts over the content’s, estimating a chapter it lacks', () => {
    const view = buildReaderView(
      { ...readerContext('essays'), pageWords: [[500, 400, 300], null] },
      chapterFixture,
      'history',
      '2',
    )
    expect(view?.words).toEqual({ page: 400, chapter: 700, book: 700 + ESTIMATED_PAGE_WORDS })
  })
})
