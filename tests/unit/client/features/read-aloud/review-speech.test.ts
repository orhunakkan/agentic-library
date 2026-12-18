import { describe, expect, it, vi } from 'vitest'
import {
  registerReviewSpeech,
  reviewSpeechData,
  reviewSpeechKey,
  withReviewSpeech,
} from '~/client/features/read-aloud/review-speech'
import type { DailyReviewItem } from '~/shared/daily-review/contract'

function item(id: string, text: string, book: { title: string; author: string }): DailyReviewItem {
  return {
    id,
    text,
    note: 'Not read aloud.',
    color: 'yellow',
    book: { slug: `book-${id}`, ...book },
    href: null,
    label: null,
    done: false,
  }
}

const ITEMS = [
  item('h1', 'It is a truth universally acknowledged.', { title: 'Pride and Prejudice', author: 'Jane Austen' }),
  item('h2', 'Work is love made visible.', { title: 'The Prophet', author: '' }),
]

describe('reviewSpeechKey', () => {
  it('names a day’s review', () => {
    expect(reviewSpeechKey('2026-12-08')).toBe('review:2026-12-08')
  })
})

describe('reviewSpeechData', () => {
  it('is a book titled Daily review, by the day, of one chapter with a page per highlight', () => {
    const data = reviewSpeechData('2026-12-08', ITEMS, 'en-GB', 'Daily review')
    expect(data.book).toMatchObject({
      slug: 'review:2026-12-08',
      title: 'Daily review',
      author: '2026-12-08',
      href: '/account/review',
      language: 'en-GB',
      image: null,
    })
    expect(data.book.coverUrl).toMatch(/^data:image\/svg\+xml/)
    expect(data.chapter).toMatchObject({ index: 0, number: null, chapterCount: 1 })
    expect(data.chapter.pages.map((p) => [p.position, p.href, p.label])).toEqual([
      [{ chapter: 'review', page: 1 }, '/account/review', 'Pride and Prejudice'],
      [{ chapter: 'review', page: 2 }, '/account/review', 'The Prophet'],
    ])
  })

  it('takes its title in the page’s language from the page that registers it', () => {
    const data = reviewSpeechData('2026-12-08', ITEMS, 'de-DE', 'Tägliche Wiederholung')
    expect(data.book.title).toBe('Tägliche Wiederholung')
    expect(data.book.chapterTitles).toEqual(['Tägliche Wiederholung'])
    expect(data.chapter.title).toBe('Tägliche Wiederholung')
  })

  it('reads each page’s book and author as a heading, then the passage, and never the note', () => {
    const [first, second] = reviewSpeechData('2026-12-08', ITEMS, 'en-GB', 'Daily review').chapter.pages
    expect(first?.text).toBe('Pride and Prejudice, by Jane Austen.\nIt is a truth universally acknowledged.')
    expect(first?.blocks).toEqual([
      { start: 0, end: 36, kind: 'heading' },
      { start: 37, end: 76, kind: 'text' },
    ])
    expect(second?.text).toBe('The Prophet.\nWork is love made visible.')
    expect(second?.blocks).toEqual([
      { start: 0, end: 12, kind: 'heading' },
      { start: 13, end: 39, kind: 'text' },
    ])
  })
})

describe('withReviewSpeech', () => {
  it('answers a registered review’s key from memory, and only its first chapter', async () => {
    const data = reviewSpeechData('2026-12-09', ITEMS, 'en-US', 'Daily review')
    registerReviewSpeech(data.book.slug, data)
    const fetch = vi.fn(async () => ({ ok: false, reason: 'not-found' }) as const)
    const read = withReviewSpeech(fetch)
    expect(await read('review:2026-12-09', 0)).toEqual({ ok: true, data })
    expect(await read('review:2026-12-09', 1)).toEqual({ ok: false, reason: 'not-found' })
    expect(await read('review:2026-01-01', 0)).toEqual({ ok: false, reason: 'not-found' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('asks the wrapped fetch for any other key', async () => {
    const fetch = vi.fn(async () => ({ ok: false, reason: 'failed' }) as const)
    expect(await withReviewSpeech(fetch)('pride-and-prejudice', 2)).toEqual({ ok: false, reason: 'failed' })
    expect(fetch).toHaveBeenCalledWith('pride-and-prejudice', 2)
  })

  it('keeps one review, the latest registered', async () => {
    const older = reviewSpeechData('2026-12-10', ITEMS, 'en-US', 'Daily review')
    const newer = reviewSpeechData('2026-12-11', ITEMS.slice(0, 1), 'en-US', 'Daily review')
    registerReviewSpeech(older.book.slug, older)
    registerReviewSpeech(newer.book.slug, newer)
    const read = withReviewSpeech(async () => ({ ok: false, reason: 'not-found' }))
    expect(await read('review:2026-12-10', 0)).toEqual({ ok: false, reason: 'not-found' })
    expect(await read('review:2026-12-11', 0)).toEqual({ ok: true, data: newer })
  })
})
