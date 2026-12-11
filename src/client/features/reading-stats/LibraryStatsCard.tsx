import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { ChartNoAxesColumn } from 'lucide-react'
import { useEffect, useState } from 'react'
import { getReadingSummary } from '~/server/account-functions'
import { intlLocale } from '~/shared/i18n/intl-locale'
import type { ReadingSummaryState } from '~/shared/reading-stats/contract'
import type { YearPace } from '~/shared/reading-stats/year-goal'
import { flushReadingTime } from './reading-time'

type Summary = Extract<ReadingSummaryState, { state: 'ready' }>

/** Today's reading against the daily goal, such as "Today: 12 of 15 min". */
export function cardTodayLine(todaySeconds: number, goalMinutes: number, met: boolean): MessageDescriptor {
  const minutes = Math.floor(todaySeconds / 60)
  return met ? msg`Today: ${minutes} min · goal met` : msg`Today: ${minutes} of ${goalMinutes} min`
}

/** "7 of 24 books this year": the books goal's progress, its count written for `locale`. */
export function cardYearLine(pace: YearPace, locale: string): MessageDescriptor {
  const done = pace.done.toLocaleString(locale)
  return msg`${done} of ${plural(pace.goal, { one: '# book this year', other: '# books this year' })}`
}

/** The reader's streak, such as "3-day streak", or null with none. */
export const cardStreakLine = (current: number): MessageDescriptor | null =>
  current >= 1 ? msg`${plural(current, { one: '#-day streak', other: '#-day streak' })}` : null

export function LibraryStatsCard() {
  const { t, i18n } = useLingui()
  const [summary, setSummary] = useState<Summary | null>(null)
  useEffect(() => {
    let live = true
    void (async () => {
      await flushReadingTime().catch(() => false)
      const state = await getReadingSummary().catch(() => null)
      if (live && state?.state === 'ready') setSummary(state)
    })()
    return () => {
      live = false
    }
  }, [])
  if (!summary) return null
  const streak = cardStreakLine(summary.current)
  return (
    <Link
      to="/account/stats"
      data-testid="library-stats"
      className="flex min-w-0 flex-[1_1_240px] flex-col justify-between gap-3 rounded-[22px] border border-line bg-surface p-6 transition hover:border-accent-line"
    >
      <h2 className="eyebrow flex items-center gap-2 text-accent">
        <ChartNoAxesColumn className="size-4" aria-hidden />
        <Trans>Your reading</Trans>
      </h2>
      <div>
        <p className="font-display text-[20px] font-bold tracking-[-0.02em] text-ink" data-testid="library-stats-today">
          {t(cardTodayLine(summary.todaySeconds, summary.goalMinutes, summary.todayMet))}
        </p>
        {streak && (
          <p className="mt-1 text-[14.5px] text-muted" data-testid="library-stats-streak">
            {t(streak)}
          </p>
        )}
        {summary.yearBooks && (
          <p className="mt-1 text-[14.5px] text-muted" data-testid="library-stats-year">
            {t(cardYearLine(summary.yearBooks, intlLocale(i18n.locale)))}
          </p>
        )}
      </div>
    </Link>
  )
}
