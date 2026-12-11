import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useRouter } from '@tanstack/react-router'
import { type FormEvent, useState } from 'react'
import { Button, Notice, TextField } from '~/client/features/account/ui'
import { deviceZone } from '~/client/features/sync/outbox'
import { type ReadingStatsState, YEAR_GOAL_LIMITS } from '~/shared/reading-stats/contract'
import type { YearPace } from '~/shared/reading-stats/year-goal'
import { type GoalProblem, type SavedYearGoal, saveYearGoal } from './stats-client'
import { paceText, type YearGoalKind, yearGoalErrorText, yearGoalSavedText, yearGoalText } from './stats-copy'

type YearGoal = Extract<ReadingStatsState, { state: 'ready' }>['yearGoal']

const METER_LABELS: Record<YearGoalKind, (year: number) => MessageDescriptor> = {
  books: (year) => msg`Books finished in ${year} against your goal`,
  hours: (year) => msg`Hours read and listened in ${year} against your goal`,
}

const HINT_ID = 'stats-year-hint'

/** A blank box is no goal; anything else the input's own checks have kept to a whole number in range. */
const countFromBox = (text: string): number | null => (text.trim() === '' ? null : Number(text))

function Progress({ kind, pace, year }: { kind: YearGoalKind; pace: YearPace; year: number }) {
  const { t, i18n } = useLingui()
  return (
    <li>
      <p className="text-[15px] text-body" data-testid={`stats-year-${kind}-progress`}>
        <span className="font-semibold text-ink">{yearGoalText(i18n, pace, kind, year)}</span>
        <span className="text-muted"> · {paceText(i18n, pace, kind)}</span>
      </p>
      <meter
        className="mt-2 h-3 w-full"
        aria-label={t(METER_LABELS[kind](year))}
        min={0}
        max={pace.goal}
        value={Math.min(pace.done, pace.goal)}
      />
    </li>
  )
}

export function YearGoalForm({ yearGoal }: { yearGoal: YearGoal }) {
  const { t, i18n } = useLingui()
  const router = useRouter()
  const { year } = yearGoal
  const [books, setBooks] = useState(String(yearGoal.books?.goal ?? ''))
  const [hours, setHours] = useState(String(yearGoal.hours?.goal ?? ''))
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState<SavedYearGoal | null>(null)
  const [problem, setProblem] = useState<GoalProblem | null>(null)

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setSaved(null)
    setProblem(null)
    const result = await saveYearGoal(countFromBox(books), countFromBox(hours), deviceZone() ?? 'UTC')
    setSaving(false)
    if (!result.ok) {
      setProblem(result.problem)
      return
    }
    setSaved(result.value)
    await router.invalidate()
  }

  const paces = (['books', 'hours'] as const).flatMap((kind) => {
    const pace = yearGoal[kind]
    return pace ? [{ kind, pace }] : []
  })

  return (
    <form onSubmit={onSubmit} className="mt-8 border-t border-line pt-6">
      <fieldset>
        <legend className="text-[14px] font-medium text-ink">
          <Trans>Yearly goals</Trans>
        </legend>
        {paces.length > 0 && (
          <ul className="mt-3 space-y-4">
            {paces.map(({ kind, pace }) => (
              <Progress key={kind} kind={kind} pace={pace} year={year} />
            ))}
          </ul>
        )}
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <TextField
            label={t`Books to finish in ${year}`}
            name="year-books"
            id="stats-year-books"
            data-testid="stats-year-books"
            type="number"
            inputMode="numeric"
            min={YEAR_GOAL_LIMITS.books.min}
            max={YEAR_GOAL_LIMITS.books.max}
            step={1}
            aria-describedby={HINT_ID}
            value={books}
            onChange={(e) => setBooks(e.target.value)}
          />
          <TextField
            label={t`Hours to read and listen in ${year}`}
            name="year-hours"
            id="stats-year-hours"
            data-testid="stats-year-hours"
            type="number"
            inputMode="numeric"
            min={YEAR_GOAL_LIMITS.hours.min}
            max={YEAR_GOAL_LIMITS.hours.max}
            step={1}
            aria-describedby={HINT_ID}
            value={hours}
            onChange={(e) => setHours(e.target.value)}
          />
        </div>
        <p id={HINT_ID} className="mt-2 text-[13px] text-muted">
          <Trans>Leave a box blank for no goal.</Trans>
        </p>
      </fieldset>
      <Button data-testid="stats-year-goal-save" disabled={saving} className="mt-4">
        {saving ? t`Saving…` : t`Save yearly goals`}
      </Button>
      {saved && (
        <Notice kind="success" data-testid="stats-year-goal-saved">
          {yearGoalSavedText(i18n, saved)}
        </Notice>
      )}
      {problem && (
        <Notice kind="error" data-testid="stats-year-goal-error">
          {yearGoalErrorText(i18n, problem)}
        </Notice>
      )}
    </form>
  )
}
