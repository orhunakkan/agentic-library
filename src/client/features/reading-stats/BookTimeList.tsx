import { useLingui } from '@lingui/react/macro'
import { AppLink } from '~/client/components/AppLink'
import type { BookTime, ReadingStatsState } from '~/shared/reading-stats/contract'
import { BOOK_TIME_EMPTY, bookTimeText, durationText, unsplitText } from './stats-copy'

type Ready = Extract<ReadingStatsState, { state: 'ready' }>

const totalOf = (book: BookTime) => book.readingSeconds + book.listeningSeconds

/** This year's time by book, each with a bar against the first book's, and from when time is split by book. */
export function BookTimeList({ books, unsplitBefore }: Pick<Ready, 'books' | 'unsplitBefore'>) {
  const { t, i18n } = useLingui()
  const most = Math.max(...books.map(totalOf), 1)
  return (
    <>
      {books.length === 0 ? (
        <p className="text-[15px] text-muted" data-testid="stats-book-time-empty">
          {t(BOOK_TIME_EMPTY)}
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {books.map((book) => (
            <li
              key={book.book}
              data-testid="stats-book-time"
              data-key={book.book}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-1.5 py-3 first:pt-0 last:pb-0"
            >
              <span className="text-[15px] font-medium [overflow-wrap:anywhere]">
                {book.href ? (
                  <AppLink
                    href={book.href}
                    data-testid="stats-book-time-link"
                    className="text-ink transition hover:text-accent"
                  >
                    {book.title}
                  </AppLink>
                ) : (
                  <span className="text-muted">{book.title}</span>
                )}
              </span>
              <span className="text-[15px] font-semibold text-ink tabular" data-testid="stats-book-time-total">
                {durationText(i18n, totalOf(book))}
              </span>
              <div aria-hidden className="col-span-2 h-2 rounded-full bg-inset">
                <div
                  className="h-full rounded-full bg-accent-fill"
                  data-testid="stats-book-time-bar"
                  style={{ width: `${(totalOf(book) / most) * 100}%` }}
                />
              </div>
              <p className="col-span-2 text-[13px] text-muted" data-testid="stats-book-time-line">
                {bookTimeText(i18n, book.sessions, book.lastDay)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {unsplitBefore && (
        <p className="mt-4 text-[13.5px] text-muted" data-testid="stats-book-time-note">
          {unsplitText(i18n, unsplitBefore)}
        </p>
      )}
    </>
  )
}
