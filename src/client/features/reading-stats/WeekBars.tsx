import { useLingui } from '@lingui/react'
import { cn } from '~/client/lib/cn'
import type { DayStats } from '~/shared/reading-stats/contract'
import { dayLabel, dayName } from './stats-copy'

export function WeekBars({ week, today, goalMinutes }: { week: DayStats[]; today: string; goalMinutes: number }) {
  const { i18n } = useLingui()
  const totalOf = (d: DayStats) => d.readingSeconds + d.listeningSeconds
  const goalSeconds = goalMinutes * 60
  const scale = Math.max(goalSeconds, ...week.map(totalOf), 1)
  const goalAt = Math.min(100, (goalSeconds / scale) * 100)
  return (
    <ol data-testid="stats-week" className="grid grid-cols-7 gap-1.5 sm:gap-3">
      {week.map((dayStats) => {
        const seconds = totalOf(dayStats)
        return (
          <li key={dayStats.day} data-testid="stats-day" data-key={dayStats.day} className="min-w-0">
            <span className="sr-only">{dayName(i18n, dayStats.day, seconds, dayStats.met)}</span>
            <div aria-hidden className="flex flex-col items-center gap-2">
              <div className="relative h-32 w-full max-w-10 rounded-lg bg-inset">
                <div
                  className={cn(
                    'absolute inset-x-0 bottom-0 rounded-lg',
                    dayStats.met ? 'bg-accent-fill' : 'bg-subtle/45',
                    seconds > 0 && 'min-h-1',
                  )}
                  style={{ height: `${(seconds / scale) * 100}%` }}
                />
                <div
                  className="absolute inset-x-0 border-t-2 border-dashed border-ink/40"
                  style={{ bottom: `${goalAt}%` }}
                />
              </div>
              <span className={cn('text-[12.5px]', dayStats.day === today ? 'font-semibold text-ink' : 'text-muted')}>
                {dayLabel(i18n, dayStats.day, today)}
              </span>
              <span className="text-[13px] font-medium text-ink tabular">{Math.floor(seconds / 60)}</span>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
