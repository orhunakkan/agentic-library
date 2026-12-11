import { Trans, useLingui } from '@lingui/react/macro'
import { useRouter } from '@tanstack/react-router'
import { type ReactNode, useId, useRef, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { SignInAgain } from '~/client/components/SignInAgain'
import { forgetFinished } from '~/client/features/reading-stats/finish'
import { intlLocale } from '~/shared/i18n/intl-locale'
import {
  type BookStatusState,
  READING_STATUSES,
  type ReadingStatus,
  type StatusView,
} from '~/shared/reading-status/status'
import { readAgain, type StatusProblem, type StatusResult, setStatus } from './status-client'
import {
  finishedLine,
  NO_STATUS,
  placeLabel,
  problemMessage,
  READ_AGAIN,
  READING_AGAIN,
  STATUS_LABEL,
  STATUS_NAMES,
  STATUS_UNAVAILABLE,
  STOPPED,
} from './status-text'

/** A book's reading status on its page: a menu to choose it, a line on the finish or where the reader stopped, and Read again. */
export function BookStatus({ slug, status }: { slug: string; status: BookStatusState }) {
  const { t } = useLingui()
  if (status.state === 'hidden') return null
  if (status.state === 'unavailable')
    return (
      <p className="mt-3 text-[13.5px] text-muted" data-testid="book-status-unavailable">
        {t(STATUS_UNAVAILABLE)}
      </p>
    )
  const { state: _, ...view } = status
  return <StatusControl key={slug} slug={slug} saved={view} />
}

/** A change to send: a status to choose (null for none), or reading a finished book again. */
type Change = { status: ReadingStatus | null } | 'read_again'

function StatusLine({ view }: { view: StatusView }) {
  const { t, i18n } = useLingui()
  const locale = intlLocale(i18n.locale)
  const line = (children: ReactNode) => (
    <p className="mt-1 text-[14px] text-muted" data-testid="book-status-line">
      {children}
    </p>
  )
  if (view.status === 'finished')
    return line(
      <time dateTime={view.finishedAt ?? undefined} suppressHydrationWarning>
        {t(finishedLine(view.finishedAt, view.reads, locale))}
      </time>,
    )
  if (view.status === 'did_not_finish') return line(view.stopped ? <StoppedAt stopped={view.stopped} /> : t(STOPPED))
  if (view.status === 'reading' && view.reads > 0) return line(t(READING_AGAIN))
  return null
}

/** "Stopped at" and a link to the place, labelled in the page's language when the label is one Folio writes. */
function StoppedAt({ stopped }: { stopped: NonNullable<StatusView['stopped']> }) {
  const { t } = useLingui()
  const known = placeLabel(stopped.label)
  const place = known ? t(known) : stopped.label
  return (
    <Trans>
      Stopped at{' '}
      <AppLink
        href={stopped.href}
        data-testid="book-status-stopped"
        className="font-semibold text-ink underline decoration-line underline-offset-4 transition hover:decoration-accent"
      >
        {place}
      </AppLink>
    </Trans>
  )
}

function StatusControl({ slug, saved: initial }: { slug: string; saved: StatusView }) {
  const { t } = useLingui()
  const router = useRouter()
  const id = useId()
  const [saved, setSaved] = useState(initial)
  const [shown, setShown] = useState(initial.status)
  const [problem, setProblem] = useState<StatusProblem | null>(null)
  const savedRef = useRef(initial)
  const busy = useRef(false)
  const waiting = useRef<Change | null>(null)

  /** The page's loader answers a new object each time it runs: adopt its status only when that changed. */
  const loaded = JSON.stringify(initial)
  const [adopted, setAdopted] = useState(loaded)
  if (loaded !== adopted) {
    setAdopted(loaded)
    if (!busy.current) {
      savedRef.current = initial
      setSaved(initial)
      setShown(initial.status)
    }
  }

  function keep(view: StatusView) {
    const leftFinished = savedRef.current.status === 'finished' && view.status !== 'finished'
    savedRef.current = view
    setSaved(view)
    if (leftFinished) forgetFinished(slug)
    void router.invalidate({ filter: (match) => match.routeId === '/library/' })
  }

  async function run(change: Change) {
    busy.current = true
    const result: StatusResult = await (change === 'read_again' ? readAgain(slug) : setStatus(slug, change.status))
    busy.current = false
    if (!result.ok) {
      waiting.current = null
      setShown(savedRef.current.status)
      setProblem(result.problem)
      return
    }
    setProblem(null)
    keep(result.value)
    const next = waiting.current
    waiting.current = null
    if (next !== null && (next === 'read_again' || next.status !== result.value.status)) void run(next)
    else setShown(result.value.status)
  }

  function choose(change: Change, show: ReadingStatus | null) {
    setShown(show)
    if (busy.current) waiting.current = change
    else void run(change)
  }

  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <label htmlFor={id} className="text-[13.5px] text-muted">
          {t(STATUS_LABEL)}
        </label>
        <select
          id={id}
          data-testid="book-status"
          value={shown ?? ''}
          onChange={(e) => {
            const next = READING_STATUSES.find((s) => s === e.target.value) ?? null
            choose({ status: next }, next)
          }}
          className="h-11 rounded-full border border-line bg-surface px-4 text-[14px] font-semibold text-body outline-none transition hover:border-accent-line hover:text-ink focus-visible:border-accent focus-visible:ring-4 focus-visible:ring-accent/15"
        >
          <option value="">{t(NO_STATUS)}</option>
          {READING_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(STATUS_NAMES[status])}
            </option>
          ))}
        </select>
        {saved.status === 'finished' && shown === 'finished' && (
          <button
            type="button"
            onClick={() => choose('read_again', 'reading')}
            data-testid="book-status-read-again"
            className="min-h-11 px-1 text-[14px] font-semibold text-muted underline decoration-line underline-offset-4 transition hover:text-ink hover:decoration-accent"
          >
            {t(READ_AGAIN)}
          </button>
        )}
      </div>
      <StatusLine view={saved} />
      {problem && (
        <p role="alert" data-testid="book-status-error" className="mt-1 text-[14px] text-red-700 dark:text-red-300">
          {t(problemMessage(problem))}
          {problem === 'signed_out' && <SignInAgain testId="book-status-sign-in" />}
        </p>
      )}
    </div>
  )
}
