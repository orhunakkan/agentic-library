import { describe, expect, it } from 'vitest'
import { type KoBook, toFolio, toKoreader } from '~/shared/koreader/position'

/**
 * Three chapters of 10, 20 and 10 pages: Folio's pages 0–9, 10–29 and 30–39. The spine has five items: a cover
 * page that starts chapter 0 too, chapter 0's file, one dropped (null), and chapters 1 and 2.
 */
const epub: KoBook = { pageCounts: [10, 20, 10], format: 'epub', fragments: [0, 0, null, 1, 2], pdfPages: null }
const pdf: KoBook = { pageCounts: [10, 20, 10], format: 'pdf', fragments: null, pdfPages: 200 }
const bare: KoBook = { ...epub, fragments: null }

describe('toFolio', () => {
  it('takes the page from the percentage when nothing else names the place', () => {
    expect(toFolio(bare, '/body/DocFragment[4]/body/p[3]/text().12', 0)).toEqual({ chapterIndex: 0, page: 1 })
    expect(toFolio(bare, '', 0.5)).toEqual({ chapterIndex: 1, page: 11 })
    expect(toFolio(bare, '', 0.999)).toEqual({ chapterIndex: 2, page: 10 })
  })

  it('takes a percentage of 1 as the last page, and one that isn’t a number from 0 to 1 as 0', () => {
    expect(toFolio(bare, '', 1)).toEqual({ chapterIndex: 2, page: 10 })
    for (const bad of [Number.NaN, -0.1, 1.5, Number.POSITIVE_INFINITY])
      expect(toFolio(bare, '', bad)).toEqual({ chapterIndex: 0, page: 1 })
  })

  it('takes the chapter from the spine item and the page within it from the percentage', () => {
    expect(toFolio(epub, '/body/DocFragment[4]/body/div/p[5]/text().40', 0.5)).toEqual({ chapterIndex: 1, page: 11 })
    /** 10% would be chapter 0, but spine item 4 is chapter 1: its first page. */
    expect(toFolio(epub, '/body/DocFragment[4]/body/p[1]/text().0', 0.1)).toEqual({ chapterIndex: 1, page: 1 })
    /** 90% would be chapter 2, but spine item 4 is chapter 1: its last page. */
    expect(toFolio(epub, '/body/DocFragment[4].0', 0.9)).toEqual({ chapterIndex: 1, page: 20 })
    expect(toFolio(epub, '/body/DocFragment[5].0', 0.01)).toEqual({ chapterIndex: 2, page: 1 })
  })

  it('reads the fragment KOReader writes after a jump from its contents', () => {
    expect(toFolio(epub, '#_doc_fragment_3', 0)).toEqual({ chapterIndex: 1, page: 1 })
  })

  it('counts a chapter two spine items start up to the next chapter a later item starts', () => {
    expect(toFolio(epub, '/body/DocFragment[1].0', 0.25)).toEqual({ chapterIndex: 0, page: 10 })
    expect(toFolio(epub, '/body/DocFragment[2].0', 0)).toEqual({ chapterIndex: 0, page: 1 })
  })

  it('falls back to the percentage for a dropped spine item or one past the map', () => {
    expect(toFolio(epub, '/body/DocFragment[3].0', 0.5)).toEqual({ chapterIndex: 1, page: 11 })
    expect(toFolio(epub, '/body/DocFragment[9].0', 0.5)).toEqual({ chapterIndex: 1, page: 11 })
    expect(toFolio(epub, '/body/DocFragment[0].0', 0.5)).toEqual({ chapterIndex: 1, page: 11 })
  })

  it('reads a PDF’s page number as its share of the book', () => {
    expect(toFolio(pdf, '1', 0.9)).toEqual({ chapterIndex: 0, page: 1 })
    expect(toFolio(pdf, '101', 0)).toEqual({ chapterIndex: 1, page: 11 })
    expect(toFolio(pdf, '200', 0)).toEqual({ chapterIndex: 2, page: 10 })
    expect(toFolio(pdf, '5000', 0)).toEqual({ chapterIndex: 2, page: 10 })
    expect(toFolio({ ...pdf, pdfPages: null }, '101', 0.25)).toEqual({ chapterIndex: 1, page: 1 })
    expect(toFolio(pdf, 'not a page', 0.25)).toEqual({ chapterIndex: 1, page: 1 })
  })
})

describe('toKoreader', () => {
  it('names the start of the last spine item at or before the place’s chapter, with the percentage', () => {
    expect(toKoreader(epub, { chapterIndex: 0, page: 1 })).toEqual({
      progress: '/body/DocFragment[2].0',
      percentage: 0,
    })
    expect(toKoreader(epub, { chapterIndex: 1, page: 11 })).toEqual({
      progress: '/body/DocFragment[4].0',
      percentage: 0.5,
    })
    expect(toKoreader(epub, { chapterIndex: 2, page: 10 })).toEqual({
      progress: '/body/DocFragment[5].0',
      percentage: 0.975,
    })
  })

  it('names the first spine item when no item starts at or before the chapter, or there is no map', () => {
    const late: KoBook = { ...epub, fragments: [null, 1, 2] }
    expect(toKoreader(late, { chapterIndex: 0, page: 3 })).toEqual({
      progress: '/body/DocFragment[1].0',
      percentage: 0.05,
    })
    expect(toKoreader(bare, { chapterIndex: 1, page: 1 })).toEqual({
      progress: '/body/DocFragment[1].0',
      percentage: 0.25,
    })
  })

  it('names a PDF’s page, from 1 to its last', () => {
    expect(toKoreader(pdf, { chapterIndex: 0, page: 1 })).toEqual({ progress: '1', percentage: 0 })
    expect(toKoreader(pdf, { chapterIndex: 1, page: 11 })).toEqual({ progress: '101', percentage: 0.5 })
    expect(toKoreader(pdf, { chapterIndex: 2, page: 10 })).toEqual({ progress: '196', percentage: 0.975 })
  })

  it('rounds the percentage to 4 places, and keeps a place past the book within it', () => {
    const odd: KoBook = { ...bare, pageCounts: [3] }
    expect(toKoreader(odd, { chapterIndex: 0, page: 2 }).percentage).toBe(0.3333)
    expect(toKoreader(epub, { chapterIndex: 7, page: 99 })).toEqual({
      progress: '/body/DocFragment[5].0',
      percentage: 0.975,
    })
  })
})
