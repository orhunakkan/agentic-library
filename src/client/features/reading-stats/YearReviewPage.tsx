import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { BookCheck } from 'lucide-react'
import type { ReactNode } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { AccountPage, Notice, Section } from '~/client/features/account/ui'
import { formatNumber } from '~/shared/i18n/intl-format'
import { yearReviewHref } from '~/shared/reading-stats/year-copy'
import type { YearReview, YearReviewState } from '~/shared/reading-stats/year-review'
import { durationText, finishedDateText, totalsText } from './stats-copy'
import { YearImage } from './YearImage'
import {
  booksFinishedText,
  busiestMonthText,
  daysText,
  highlightsText,
  noBooksFinishedText,
  runText,
  yearEmptyText,
  yearTitleText,
} from './year-text'

type Shown = Exclude<YearReviewState, { state: 'signed_out' } | { state: 'not_found' }>

const YEAR_REVIEW_UNAVAILABLE = msg`Your year in review can’t be loaded right now. Try again in a moment.`

const linkClass = 'font-medium text-ink transition [overflow-wrap:anywhere] hover:text-accent'

export function YearReviewPage({ data }: { data: Shown }) {
  const { t, i18n } = useLingui()
  if (data.state === 'unavailable') {
    return (
      <AccountPage eyebrow={t`Reading stats`} title={t`Year in review`} titleTestId="year-review-title">
        <Notice kind="error" data-testid="year-review-unavailable">
          {t(YEAR_REVIEW_UNAVAILABLE)}
        </Notice>
      </AccountPage>
    )
  }
  const { review, years } = data
  const empty =
    review.readingSeconds + review.listeningSeconds === 0 && review.finished.length === 0 && review.highlights === 0
  return (
    <AccountPage
      eyebrow={t`Reading stats`}
      title={yearTitleText(i18n, review.year, review.complete)}
      titleTestId="year-review-title"
    >
      {empty ? (
        <p className="mt-10 text-[15px] leading-relaxed text-muted" data-testid="year-review-empty">
          {yearEmptyText(i18n, review.year, review.complete)}
        </p>
      ) : (
        <>
          <YearImage review={review} />
          <Section id="numbers" title={t`The year in numbers`}>
            <YearNumbers review={review} />
          </Section>
          <Section id="books" title={t`Books you finished`}>
            <YearBooks review={review} />
          </Section>
        </>
      )}
      <OtherYears year={review.year} years={years} />
    </AccountPage>
  )
}

function Stat({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div
      data-testid="year-review-stat"
      data-key={id}
      className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0"
    >
      <dt className="text-[14.5px] text-muted">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  )
}

const value = 'block text-[16px] font-semibold text-ink tabular'
const detail = 'block text-[13px] text-muted'

function YearNumbers({ review }: { review: YearReview }) {
  const { t, i18n } = useLingui()
  const rereads = review.finished.filter((b) => b.reread).length
  const most = review.mostHighlighted
  return (
    <dl className="divide-y divide-line">
      <Stat id="time" label={t`Time reading and listening`}>
        <span className={value}>{durationText(i18n, review.readingSeconds + review.listeningSeconds)}</span>
        <span className={detail}>
          {totalsText(i18n, { reading: review.readingSeconds, listening: review.listeningSeconds })}
        </span>
      </Stat>
      <Stat id="days" label={t`Days read`}>
        <span className={value}>{daysText(i18n, review.daysRead)}</span>
      </Stat>
      <Stat id="run" label={t`Longest run`}>
        <span className={value}>{runText(i18n, review.longestRun)}</span>
      </Stat>
      <Stat id="month" label={t`Busiest month`}>
        <span className={value}>
          {review.busiestMonth ? busiestMonthText(i18n, review.busiestMonth.month) : t`None`}
        </span>
      </Stat>
      <Stat id="finished" label={t`Books finished`}>
        <span className={value}>{booksFinishedText(i18n, review.finished.length, rereads)}</span>
      </Stat>
      <Stat id="highlights" label={t`Highlights made`}>
        <span className={value}>{formatNumber(i18n.locale, review.highlights)}</span>
      </Stat>
      <Stat id="most" label={t`Most highlighted`}>
        {most ? (
          <>
            <span className={value}>
              {most.href ? (
                <AppLink href={most.href} data-testid="year-review-most-link" className={linkClass}>
                  {most.title}
                </AppLink>
              ) : (
                most.title
              )}
            </span>
            <span className={detail}>{highlightsText(i18n, most.count)}</span>
          </>
        ) : (
          <span className={value}>{t`None`}</span>
        )}
      </Stat>
    </dl>
  )
}

function YearBooks({ review }: { review: YearReview }) {
  const { i18n } = useLingui()
  if (review.finished.length === 0) {
    return <p className="text-[15px] text-muted">{noBooksFinishedText(i18n, review.year)}</p>
  }
  /** Mid-year, so a finish date in the review's own year reads without its year. */
  const inYear = new Date(review.year, 6, 1)
  return (
    <ol className="divide-y divide-line">
      {review.finished.map((book) => (
        <li
          key={`${book.book}-${book.finishedAt}`}
          data-testid="year-review-book"
          data-key={book.book}
          className="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
        >
          <BookCheck className="mt-0.5 size-5 shrink-0 text-subtle" aria-hidden />
          <div className="min-w-0 text-[14.5px]">
            {book.href ? (
              <AppLink href={book.href} data-testid="year-review-book-link" className={linkClass}>
                {book.title}
              </AppLink>
            ) : (
              <p className="font-medium text-ink [overflow-wrap:anywhere]">{book.title}</p>
            )}
            {book.author && <p className="text-muted">{book.author}</p>}
            <p className="text-muted">
              <time dateTime={book.finishedAt} suppressHydrationWarning>
                {finishedDateText(i18n, book.finishedAt, inYear)}
              </time>
            </p>
            {book.reread && (
              <p className="text-muted">
                <Trans context="a book that was read once more">Read again</Trans>
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  )
}

function OtherYears({ year, years }: { year: number; years: number[] }) {
  const { t } = useLingui()
  const others = years.filter((y) => y !== year)
  return (
    <nav aria-label={t`Other years`} className="mt-10 flex flex-wrap items-center gap-2">
      <AppLink
        href="/account/stats"
        data-testid="year-review-stats"
        className="mr-2 text-[14.5px] font-medium text-muted underline underline-offset-4 transition hover:text-ink"
      >
        <Trans>All reading stats</Trans>
      </AppLink>
      {others.map((other) => (
        <AppLink
          key={other}
          href={yearReviewHref(other)}
          data-testid="year-review-year"
          className="inline-flex min-h-10 items-center rounded-full border border-line px-4 text-[14px] font-semibold text-ink transition hover:bg-panel"
        >
          {other}
        </AppLink>
      ))}
    </nav>
  )
}
