import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { coverUrlOf, privateCover } from '~/shared/content/private-book'
import { DAILY_REVIEW_PATH, type DailyReviewItem } from '~/shared/daily-review/contract'
import type { SpeechChapterData, SpeechPage } from '~/shared/read-aloud/speech-text'
import type { FetchResult } from './controller'

const PREFIX = 'review:'

/** The key read aloud reads a day's daily review under, in place of a book's slug: see `isMemorySpeechKey`. */
export const reviewSpeechKey = (day: string) => `${PREFIX}${day}`

/** The chapter slug the review's pages are read under. */
const REVIEW_CHAPTER = 'review'

/**
 * A highlight as one page: its book and author said as a heading in the page's language, then the passage. The note
 * isn't read.
 */
function pageOf(i18n: I18n, item: DailyReviewItem, index: number): SpeechPage {
  const { title, author } = item.book
  const heading = author ? i18n._(msg`${title}, by ${author}.`) : `${title}.`
  const start = heading.length + 1
  return {
    position: { chapter: REVIEW_CHAPTER, page: index + 1 },
    href: DAILY_REVIEW_PATH,
    label: item.book.title,
    text: `${heading}\n${item.text}`,
    blocks: [
      { start: 0, end: heading.length, kind: 'heading' },
      { start, end: start + item.text.length, kind: 'text' },
    ],
  }
}

/**
 * A day's highlights as read aloud reads a book: titled “Daily review” in the page's language (`i18n`), with the day as
 * its author, and one chapter with a page per highlight, in the order given. Every passage is read in `language`, the
 * browser's, as a repository file is.
 */
export function reviewSpeechData(
  day: string,
  items: readonly DailyReviewItem[],
  language: string,
  i18n: I18n,
): SpeechChapterData {
  const title = i18n._(msg`Daily review`)
  return {
    book: {
      slug: reviewSpeechKey(day),
      title,
      author: day,
      href: DAILY_REVIEW_PATH,
      coverUrl: coverUrlOf(null, title, day),
      cover: privateCover(title),
      image: null,
      language,
      chapterTitles: [title],
    },
    chapter: {
      index: 0,
      slug: REVIEW_CHAPTER,
      title,
      number: null,
      chapterCount: 1,
      pages: items.map((item, index) => pageOf(i18n, item, index)),
    },
  }
}

/** The review being listened to: one at a time, as a page holds one day's review. */
let current: { key: string; data: SpeechChapterData } | null = null

/** Keeps a review's speech in memory, for read aloud to find by its key, in place of the one kept before. */
export function registerReviewSpeech(key: string, data: SpeechChapterData): void {
  current = { key, data }
}

/** A chapter fetch that answers a review's key from memory, and asks `fetch` for anything else. */
export function withReviewSpeech(
  fetch: (book: string, chapter: number) => Promise<FetchResult>,
): (book: string, chapter: number) => Promise<FetchResult> {
  return async (book, chapter) => {
    if (!book.startsWith(PREFIX)) return fetch(book, chapter)
    return current?.key === book && chapter === 0
      ? { ok: true, data: current.data }
      : { ok: false, reason: 'not-found' }
  }
}
