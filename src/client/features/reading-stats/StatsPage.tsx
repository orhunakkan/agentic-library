import { Trans, useLingui } from '@lingui/react/macro'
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
  bestText,
  durationText,
  STATS_EMPTY,
  STATS_INTRO,
  STATS_UNAVAILABLE,
  speedText,
  streakText,
  TOTAL_LABELS,
  todayText,
  totalsText,
} from './stats-copy'
import { WeekBars } from './WeekBars'
import { YearCalendar } from './YearCalendar'
import { YearGoalForm } from './YearGoalForm'

type Ready = Extract<ReadingStatsState, { state: 'ready' }>

export function StatsPage({ data }: { data: Exclude<ReadingStatsState, { state: 'signed_out' }> }) {
  const { t } = useLingui()
  const router = useRouter()
  useEffect(() => {
    void flushReadingTime().then((sent) => {
      if (sent) void router.invalidate()
    })
  }, [router])

  return (
    <AccountPage eyebrow={t`Account`} title={t`Reading stats`} titleTestId="stats-title" lead={t(STATS_INTRO)}>
      {data.state === 'unavailable' ? (
        <Notice kind="error" data-testid="stats-unavailable">
          {t(STATS_UNAVAILABLE)}
        </Notice>
      ) : (
        <ReadyStats data={data} />
      )}
    </AccountPage>
  )
}

function ReadyStats({ data }: { data: Ready }) {
  const { t, i18n } = useLingui()
  const goalSeconds = data.goalMinutes * 60
  const best = bestText(i18n, data.best)
  return (
    <>
      <Section id="today" title={t`Today`}>
        <p className="font-display text-[22px] font-bold tracking-[-0.02em] text-ink" data-testid="stats-today">
          {todayText(i18n, data.todaySeconds, data.goalMinutes, data.todayMet)}
        </p>
        <meter
          className="mt-3 h-3 w-full"
          data-testid="stats-today-meter"
          aria-label={t`Today’s minutes against your goal`}
          min={0}
          max={goalSeconds}
          value={Math.min(data.todaySeconds, goalSeconds)}
        />
        <p className="mt-4 text-[15px] text-body" data-testid="stats-streak">
          {streakText(i18n, data.current, data.todayMet, data.toKeepSeconds)}
        </p>
        {best && (
          <p className="mt-1 text-[14px] text-muted" data-testid="stats-best-streak">
            {best}
          </p>
        )}
      </Section>

      <Section id="goal" title={t`Goals`}>
        <GoalForm goalMinutes={data.goalMinutes} />
        {/** Keyed by year, so the boxes start blank for a new year rather than keep last year's numbers. */}
        <YearGoalForm key={data.yearGoal.year} yearGoal={data.yearGoal} />
      </Section>

      {data.hasAny ? (
        <>
          <Section id="week" title={t`The last 7 days`}>
            <WeekBars week={data.week} today={data.today} goalMinutes={data.goalMinutes} />
          </Section>
          <Section id="calendar" title={t`The last year`}>
            <YearCalendar calendar={data.calendar} />
          </Section>
          <Section id="totals" title={t`Totals`}>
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
                    <dt className="text-[14.5px] text-muted">{t(TOTAL_LABELS[key])}</dt>
                    <dd className="text-right">
                      <span className="block text-[16px] font-semibold text-ink tabular">
                        {durationText(i18n, total.reading + total.listening)}
                      </span>
                      <span className="block text-[13px] text-muted">{totalsText(i18n, total)}</span>
                    </dd>
                  </div>
                )
              })}
              <div
                data-testid="stats-speed"
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0"
              >
                <dt className="text-[14.5px] text-muted">
                  <Trans>Reading speed</Trans>
                </dt>
                <dd className="text-right text-[14.5px] text-ink" data-testid="stats-speed-line">
                  {speedText(i18n, data.speed)}
                </dd>
              </div>
            </dl>
          </Section>
          <Section id="book-time" title={t`Time by book`}>
            <BookTimeList books={data.books} unsplitBefore={data.unsplitBefore} />
          </Section>
          <Section id="sessions" title={t`Recent sessions`}>
            <SessionList sessions={data.sessions} zone={data.zone} />
          </Section>
        </>
      ) : (
        <p className="mt-10 text-[15px] leading-relaxed text-muted" data-testid="stats-empty">
          {t(STATS_EMPTY)}
        </p>
      )}

      <Section id="finished" title={t`Books finished`}>
        <FinishedList books={data.finished} thisYear={data.finishedThisYear} />
      </Section>

      <Section id="year-review" title={t`Year in review`}>
        <YearReviewLinks today={data.today} years={data.years} />
      </Section>
    </>
  )
}

const yearLinkClass =
  'inline-flex min-h-10 items-center rounded-full border border-line px-4 text-[14px] font-semibold text-ink transition hover:bg-panel'

function YearReviewLinks({ today, years }: { today: string; years: number[] }) {
  const { t } = useLingui()
  const current = Number(today.slice(0, 4))
  const earlier = years.filter((year) => year < current)
  return (
    <>
      <AppLink
        href={yearReviewHref(current)}
        data-testid="stats-year-review"
        className="text-[16px] font-semibold text-ink underline decoration-line underline-offset-4 transition hover:text-accent"
      >
        <Trans>See your {current} in reading</Trans>
      </AppLink>
      {earlier.length > 0 && (
        <nav aria-label={t`Earlier years`} className="mt-4">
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
