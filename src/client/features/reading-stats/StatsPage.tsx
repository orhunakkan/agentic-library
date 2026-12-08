import { useRouter } from '@tanstack/react-router'
import { useEffect } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { AccountPage, Notice, Section } from '~/client/features/account/ui'
import type { ReadingStatsState } from '~/shared/reading-stats/contract'
import { yearReviewHref } from '~/shared/reading-stats/year-copy'
import { BookTimeList } from './BookTimeList'
import { FinishedList } from './FinishedList'
import { GoalForm } from './GoalForm'
import { flushReadingTime } from './reading-time'
import { SessionList } from './SessionList'
import {
  bestLine,
  formatDuration,
  STATS_EMPTY,
  STATS_INTRO,
  STATS_UNAVAILABLE,
  speedLine,
  streakLine,
  TOTAL_LABELS,
  todayLine,
  totalsLine,
} from './stats-copy'
import { WeekBars } from './WeekBars'
import { YearCalendar } from './YearCalendar'
import { YearGoalForm } from './YearGoalForm'

type Ready = Extract<ReadingStatsState, { state: 'ready' }>

export function StatsPage({ data }: { data: Exclude<ReadingStatsState, { state: 'signed_out' }> }) {
  const router = useRouter()
  useEffect(() => {
    void flushReadingTime().then((sent) => {
      if (sent) void router.invalidate()
    })
  }, [router])

  return (
    <AccountPage eyebrow="Account" title="Reading stats" titleTestId="stats-title" lead={STATS_INTRO}>
      {data.state === 'unavailable' ? (
        <Notice kind="error" data-testid="stats-unavailable">
          {STATS_UNAVAILABLE}
        </Notice>
      ) : (
        <ReadyStats data={data} />
      )}
    </AccountPage>
  )
}

function ReadyStats({ data }: { data: Ready }) {
  const goalSeconds = data.goalMinutes * 60
  const best = bestLine(data.best)
  return (
    <>
      <Section id="today" title="Today">
        <p className="font-display text-[22px] font-bold tracking-[-0.02em] text-ink" data-testid="stats-today">
          {todayLine(data.todaySeconds, data.goalMinutes, data.todayMet)}
        </p>
        <meter
          className="mt-3 h-3 w-full"
          data-testid="stats-today-meter"
          aria-label="Today’s minutes against your goal"
          min={0}
          max={goalSeconds}
          value={Math.min(data.todaySeconds, goalSeconds)}
        />
        <p className="mt-4 text-[15px] text-body" data-testid="stats-streak">
          {streakLine(data.current, data.todayMet, data.toKeepSeconds)}
        </p>
        {best && (
          <p className="mt-1 text-[14px] text-muted" data-testid="stats-best-streak">
            {best}
          </p>
        )}
      </Section>

      <Section id="goal" title="Goals">
        <GoalForm goalMinutes={data.goalMinutes} />
        {/** Keyed by year, so the boxes start blank for a new year rather than keep last year's numbers. */}
        <YearGoalForm key={data.yearGoal.year} yearGoal={data.yearGoal} />
      </Section>

      {data.hasAny ? (
        <>
          <Section id="week" title="The last 7 days">
            <WeekBars week={data.week} today={data.today} goalMinutes={data.goalMinutes} />
          </Section>
          <Section id="calendar" title="The last year">
            <YearCalendar calendar={data.calendar} />
          </Section>
          <Section id="totals" title="Totals">
            <dl className="divide-y divide-line">
              {(['week', 'month', 'year', 'all'] as const).map((key) => {
                const total = data.totals[key]
                return (
                  <div
                    key={key}
                    data-testid="stats-total"
                    data-key={key}
                    className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0"
                  >
                    <dt className="text-[14.5px] text-muted">{TOTAL_LABELS[key]}</dt>
                    <dd className="text-right">
                      <span className="block text-[16px] font-semibold text-ink tabular">
                        {formatDuration(total.reading + total.listening)}
                      </span>
                      <span className="block text-[13px] text-muted">{totalsLine(total)}</span>
                    </dd>
                  </div>
                )
              })}
              <div
                data-testid="stats-speed"
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0"
              >
                <dt className="text-[14.5px] text-muted">Reading speed</dt>
                <dd className="text-right text-[14.5px] text-ink" data-testid="stats-speed-line">
                  {speedLine(data.speed)}
                </dd>
              </div>
            </dl>
          </Section>
          <Section id="book-time" title="Time by book">
            <BookTimeList books={data.books} unsplitBefore={data.unsplitBefore} />
          </Section>
          <Section id="sessions" title="Recent sessions">
            <SessionList sessions={data.sessions} zone={data.zone} />
          </Section>
        </>
      ) : (
        <p className="mt-10 text-[15px] leading-relaxed text-muted" data-testid="stats-empty">
          {STATS_EMPTY}
        </p>
      )}

      <Section id="finished" title="Books finished">
        <FinishedList books={data.finished} thisYear={data.finishedThisYear} />
      </Section>

      <Section id="year-review" title="Year in review">
        <YearReviewLinks today={data.today} years={data.years} />
      </Section>
    </>
  )
}

const yearLinkClass =
  'inline-flex min-h-10 items-center rounded-full border border-line px-4 text-[14px] font-semibold text-ink transition hover:bg-panel'

function YearReviewLinks({ today, years }: { today: string; years: number[] }) {
  const current = Number(today.slice(0, 4))
  const earlier = years.filter((year) => year < current)
  return (
    <>
      <AppLink
        href={yearReviewHref(current)}
        data-testid="stats-year-review"
        className="text-[16px] font-semibold text-ink underline decoration-line underline-offset-4 transition hover:text-accent"
      >
        See your {current} in reading
      </AppLink>
      {earlier.length > 0 && (
        <nav aria-label="Earlier years" className="mt-4">
          <ul className="flex flex-wrap gap-2">
            {earlier.map((year) => (
              <li key={year}>
                <AppLink href={yearReviewHref(year)} data-testid="stats-year-review-year" className={yearLinkClass}>
                  {year}
                </AppLink>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </>
  )
}
