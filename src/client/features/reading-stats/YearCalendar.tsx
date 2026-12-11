import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import { cn } from '~/client/lib/cn'
import type { CalendarDay } from '~/shared/reading-stats/contract'
import { type CalendarLevel, calendarLevel, calendarWeeks, monthRows } from './calendar'

const CELL_PX = 11
const GAP_PX = 3
const LABEL_PX = 14

/** Each level's shade, from the inset colour for no reading to the full accent fill for twice the goal. */
const LEVEL_CLASSES: Record<CalendarLevel, string> = {
  0: 'bg-inset',
  1: 'bg-accent-fill/25',
  2: 'bg-accent-fill/50',
  3: 'bg-accent-fill/75',
  4: 'bg-accent-fill',
}

const cellClass = (level: CalendarLevel) => cn('rounded-[2px]', LEVEL_CLASSES[level])

/**
 * The last year as a grid of days, a week a column from Sunday, newest on the right, shaded against each day's goal.
 * The grid is hidden from screen readers, which get a table of each month's days and time instead. Its box scrolls
 * sideways where the year doesn't fit, by keyboard too, and starts at today. Forced colours keep the shades, as the grid has no text.
 * The sizes and the scrolling are inline styles, as they hold however the stylesheet loads.
 */
export function YearCalendar({ calendar }: { calendar: CalendarDay[] }) {
  const { t, i18n } = useLingui()
  const scroller = useRef<HTMLElement>(null)
  useEffect(() => {
    const box = scroller.current
    if (box) box.scrollLeft = box.scrollWidth
  }, [])
  const weeks = calendarWeeks(calendar, i18n.locale)
  return (
    <div data-testid="stats-calendar">
      {/** A box that scrolls is in the tab order, so it is a named region a keyboard can scroll, around the hidden grid. */}
      <section
        ref={scroller}
        aria-label={t`The last year, day by day`}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling box needs focus for a keyboard to scroll it.
        tabIndex={0}
        className="rounded-md pb-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent forced-colors:forced-color-adjust-none"
        style={{ overflowX: 'auto' }}
      >
        <div
          aria-hidden
          data-testid="stats-calendar-grid"
          style={{
            display: 'grid',
            gridAutoFlow: 'column',
            gridTemplateColumns: `repeat(${weeks.length}, ${CELL_PX}px)`,
            gridTemplateRows: `${LABEL_PX}px repeat(7, ${CELL_PX}px)`,
            gap: GAP_PX,
          }}
        >
          {weeks.map((week) => (
            <WeekColumn key={week.days[0]?.day} month={week.month} days={week.days} />
          ))}
        </div>
      </section>
      <div aria-hidden className="mt-2 flex items-center justify-end gap-1 text-[12px] text-muted">
        <span className="mr-1">
          <Trans>Less</Trans>
        </span>
        {([0, 1, 2, 3, 4] as const).map((level) => (
          <span
            key={level}
            className={cn(cellClass(level), 'forced-colors:forced-color-adjust-none')}
            style={{ width: CELL_PX, height: CELL_PX }}
          />
        ))}
        <span className="ml-1">
          <Trans>More</Trans>
        </span>
      </div>
      <table className="sr-only">
        <caption>
          <Trans>Your reading by month, the last year</Trans>
        </caption>
        <thead>
          <tr>
            <th scope="col">
              <Trans>Month</Trans>
            </th>
            <th scope="col">
              <Trans>Days read and time</Trans>
            </th>
          </tr>
        </thead>
        <tbody>
          {monthRows(calendar, i18n).map((row) => (
            <tr key={row.month} data-testid="stats-calendar-month">
              <th scope="row">{row.label}</th>
              <td>{row.line}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * A week's column: the month's initial above it when a month starts there, then a cell a day from Sunday. Only the
 * last week is short, so no cell of another week moves up into its gap.
 */
function WeekColumn({ month, days }: { month: string | null; days: CalendarDay[] }) {
  return (
    <>
      <span className="text-[10px] leading-[14px] text-muted">{month}</span>
      {days.map((day) => {
        const level = calendarLevel(day)
        return (
          <span
            key={day.day}
            data-testid="stats-calendar-day"
            data-key={day.day}
            data-level={level}
            className={cellClass(level)}
          />
        )
      })}
    </>
  )
}
