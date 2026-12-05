import { pagedBlockText } from '~/shared/highlights/page-text'
import { countWords } from '~/shared/import/render'
import type { BookContent } from './schema'

/** The words a page is taken to hold when its chapter's counts are missing, near the middle of the import's 450 to 650. */
export const ESTIMATED_PAGE_WORDS = 550

/** The words on this page, from it to the end of its chapter, and from it to the end of the book, each with it. */
export interface WordsLeft {
  page: number
  chapter: number
  book: number
}

const counted = new WeakMap<BookContent, number[][]>()

/**
 * The words on each page, per chapter, counted once per content object. A paged book's blocks are counted one by
 * one, so the last word of one paragraph and the first of the next stay two words.
 */
export function pageWords(content: BookContent): number[][] {
  let words = counted.get(content)
  if (!words) {
    words = countPages(content)
    counted.set(content, words)
  }
  return words
}

function countPages(content: BookContent): number[][] {
  if (content.kind === 'chapter') return content.chapters.map((chapter) => chapter.pages.map(countWords))
  const pages = new Map(content.pages.map((page) => [page.pageNumber, page.blocks]))
  return content.chapters.map((chapter) =>
    Array.from({ length: chapter.endPage - chapter.startPage + 1 }, (_, i) =>
      (pages.get(chapter.startPage + i) ?? []).reduce((sum, block) => sum + countWords(pagedBlockText(block)), 0),
    ),
  )
}

/** The counts for chapters of these page counts, estimating each chapter whose counts are missing or don't fit. */
export function fitPageWords(
  words: readonly (readonly number[] | null | undefined)[],
  pageCounts: readonly number[],
): (readonly number[])[] {
  return pageCounts.map((count, i) => {
    const chapter = words[i]
    return chapter?.length === count ? chapter : Array<number>(count).fill(ESTIMATED_PAGE_WORDS)
  })
}

const sum = (counts: readonly number[]) => counts.reduce((total, n) => total + n, 0)

export function wordsLeft(words: readonly (readonly number[])[], chapterIndex: number, pageIndex: number): WordsLeft {
  const chapter = sum(words[chapterIndex]?.slice(pageIndex) ?? [])
  return {
    page: words[chapterIndex]?.[pageIndex] ?? 0,
    chapter,
    book: chapter + sum(words.slice(chapterIndex + 1).flat()),
  }
}
