import '@tanstack/react-start/server-only'
import { addDays, type Day, dayIn } from '~/shared/reading-stats/days'
import { MIN_READ_DAY_SECONDS, type YearBook, type YearReview } from '~/shared/reading-stats/year-review'
import type { DayTotal } from './store.ts'
import { perDay } from './view.ts'

/** A finished read with its book's label. */
export interface ResolvedRead extends Omit<YearBook, 'finishedAt' | 'reread'> {
  finishedAt: Date
}

/** The year's highlights on one book, with its label; `href` is null for a book no longer in the library. */
export interface ResolvedHighlights {
  book: string
  title: string
  href: string | null
  count: number
}

export interface YearRows {
  year: number
  today: Day
  zone: string
  totals: readonly DayTotal[]
  /** Every read the reader has, in any year, so a re-read can be told from a first read. */
  finished: readonly ResolvedRead[]
  /** The year's highlights, per book. */
  highlights: readonly ResolvedHighlights[]
}

function longestRunOf(days: readonly Day[]): number {
  let best = 0
  let run = 0
  let previous: Day | null = null
  for (const day of days) {
    run = previous !== null && addDays(previous, 1) === day ? run + 1 : 1
    best = Math.max(best, run)
    previous = day
  }
  return best
}

function busiestMonthOf(days: ReadonlyMap<Day, number>): YearReview['busiestMonth'] {
  const months = new Map<number, number>()
  for (const [day, seconds] of days) {
    const month = Number(day.slice(5, 7))
    months.set(month, (months.get(month) ?? 0) + seconds)
  }
  let busiest: YearReview['busiestMonth'] = null
  for (const [month, seconds] of [...months].sort((a, b) => a[0] - b[0])) {
    if (seconds > 0 && (!busiest || seconds > busiest.seconds)) busiest = { month, seconds }
  }
  return busiest
}

/** The year's finishes, oldest first, each marked a re-read when the book was finished before, in any year. */
function finishedIn(rows: YearRows): YearBook[] {
  const prefix = `${rows.year}-`
  const seen = new Set<string>()
  const books: YearBook[] = []
  for (const read of [...rows.finished].sort((a, b) => a.finishedAt.getTime() - b.finishedAt.getTime())) {
    const reread = seen.has(read.book)
    seen.add(read.book)
    if (!dayIn(read.finishedAt, rows.zone).startsWith(prefix)) continue
    books.push({
      book: read.book,
      title: read.title,
      author: read.author,
      href: read.href,
      finishedAt: read.finishedAt.toISOString(),
      reread,
    })
  }
  return books
}

/** The most-highlighted book still in the library: the most highlights, then the title, then the slug. */
function mostHighlightedOf(highlights: readonly ResolvedHighlights[]): YearReview['mostHighlighted'] {
  const [top] = highlights
    .filter((h) => h.href !== null && h.count > 0)
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title, 'en') || a.book.localeCompare(b.book))
  return top ? { book: top.book, title: top.title, href: top.href, count: top.count } : null
}

/** The reader's year, from their day totals, reads and highlights, worked out in their time zone. */
export function toYearReview(rows: YearRows): YearReview {
  const prefix = `${rows.year}-`
  const days = [...perDay(rows.totals, rows.today)].filter(([day]) => day.startsWith(prefix))
  let readingSeconds = 0
  let listeningSeconds = 0
  for (const [, total] of days) {
    readingSeconds += total.reading
    listeningSeconds += total.listening
  }
  const sums = new Map(days.map(([day, total]) => [day, total.reading + total.listening]))
  const readDays = [...sums]
    .filter(([, seconds]) => seconds >= MIN_READ_DAY_SECONDS)
    .map(([day]) => day)
    .sort()
  return {
    year: rows.year,
    complete: rows.today.slice(0, 4) > String(rows.year),
    readingSeconds,
    listeningSeconds,
    daysRead: readDays.length,
    longestRun: longestRunOf(readDays),
    busiestMonth: busiestMonthOf(sums),
    finished: finishedIn(rows),
    highlights: rows.highlights.reduce((sum, h) => sum + h.count, 0),
    mostHighlighted: mostHighlightedOf(rows.highlights),
  }
}
