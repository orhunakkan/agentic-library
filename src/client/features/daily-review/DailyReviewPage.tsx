import { Link } from '@tanstack/react-router'
import { type MouseEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { AccountPage, Button, mutedText, Notice, Section } from '~/client/features/account/ui'
import { SWATCH } from '~/client/features/highlights/HighlightPopover'
import { cn } from '~/client/lib/cn'
import {
  DAILY_REVIEW_PATH,
  type DailyReviewItem,
  type DailyReviewState,
  type ReviewAction,
} from '~/shared/daily-review/contract'
import { DAILY_SIZES } from '~/shared/daily-review/pick'
import { COLOR_NAMES } from '~/shared/highlights/colors'
import { reviewHighlight } from './review-client'

type Ready = Extract<DailyReviewState, { state: 'ready' }>

const LEAD = 'A few of your highlights each day, from across your books.'

const ACTIONS: { action: ReviewAction; label: string; variant: 'primary' | 'secondary' }[] = [
  { action: 'keep', label: 'Keep', variant: 'primary' },
  { action: 'less', label: 'Less often', variant: 'secondary' },
  { action: 'retire', label: 'Don’t show again', variant: 'secondary' },
]

export function DailyReviewPage({
  state,
  notices,
}: {
  state: Exclude<DailyReviewState, { state: 'signed_out' }>
  notices?: ReactNode
}) {
  return (
    <AccountPage eyebrow="Highlights" title="Daily review" titleTestId="daily-review-title" lead={LEAD}>
      {notices}
      {state.state === 'unavailable' ? (
        <Notice kind="error" data-testid="daily-review-unavailable">
          Your daily review couldn’t be read. Try again in a few minutes.
        </Notice>
      ) : (
        <ReadyReview state={state} />
      )}
    </AccountPage>
  )
}

function ReadyReview({ state }: { state: Ready }) {
  const [done, setDone] = useState(() => new Set(state.items.filter((i) => i.done).map((i) => i.id)))
  const [failed, setFailed] = useState(false)
  const saving = useRef(false)
  /** A new state from the server, after a reload or a plain form, starts from what it says is done. */
  useEffect(() => {
    setDone(new Set(state.items.filter((i) => i.done).map((i) => i.id)))
  }, [state])

  const total = state.items.length
  const current = state.items.find((i) => !done.has(i.id))

  async function act(event: MouseEvent<HTMLButtonElement>, id: string, action: ReviewAction) {
    event.preventDefault()
    if (saving.current) return
    saving.current = true
    const result = await reviewHighlight(id, action)
    saving.current = false
    setFailed(!result.ok)
    if (result.ok) setDone((before) => new Set(before).add(id))
  }

  return (
    <>
      {state.size === 0 ? (
        <p className={cn(mutedText, 'mt-6')} data-testid="daily-review-off">
          Daily review is off.
        </p>
      ) : total === 0 ? (
        <p className={cn(mutedText, 'mt-6')} data-testid="daily-review-empty">
          Highlight passages while you read, and a few will come back here each day.{' '}
          <Link to="/library" className="font-medium text-accent underline-offset-2 hover:underline">
            Go to your library
          </Link>
        </p>
      ) : (
        <>
          <p className="mt-6 text-[14px] font-medium text-muted" data-testid="daily-review-progress">
            {Math.min(done.size + 1, total)} of {total}
          </p>
          {failed && (
            <Notice kind="error" data-testid="daily-review-failed">
              Couldn’t save that. Try again.
            </Notice>
          )}
          {current ? (
            <ReviewCard item={current} onAct={act} />
          ) : (
            <p
              className="mt-4 font-display text-[22px] font-bold tracking-[-0.02em] text-ink"
              data-testid="daily-review-done"
            >
              That’s today’s review. More tomorrow.
            </p>
          )}
        </>
      )}
      <SizeForm size={state.size} />
    </>
  )
}

function ReviewCard({
  item,
  onAct,
}: {
  item: DailyReviewItem
  onAct: (event: MouseEvent<HTMLButtonElement>, id: string, action: ReviewAction) => void
}) {
  return (
    <article
      className="mt-4 rounded-[22px] border border-line bg-surface p-5 md:p-6"
      data-testid="daily-review-item"
      data-key={item.id}
      aria-label={`From ${item.book.title}`}
    >
      <div className="flex gap-3">
        <span aria-hidden className={cn('w-1 shrink-0 rounded-full', SWATCH[item.color])} />
        <div className="min-w-0 flex-1">
          <span className="sr-only">{COLOR_NAMES[item.color]} highlight: </span>
          <blockquote className="font-serif text-[18px] leading-relaxed whitespace-pre-line text-ink [overflow-wrap:anywhere]">
            {item.text}
          </blockquote>
          {item.note && (
            <p
              className="mt-3 leading-relaxed whitespace-pre-line text-muted [overflow-wrap:anywhere]"
              data-testid="daily-review-note"
            >
              <span className="sr-only">Note: </span>
              {item.note}
            </p>
          )}
          <p className="mt-4 text-[14px] text-muted">
            <span className="font-medium text-ink">{item.book.title}</span>
            {item.book.author && (
              <>
                {' · '}
                <span>{item.book.author}</span>
              </>
            )}
          </p>
          {item.href && (
            <AppLink
              href={item.href}
              preload={false}
              data-testid="daily-review-open"
              className="mt-2 inline-flex min-h-9 items-center rounded-full bg-accent/12 px-3 text-[13px] font-medium text-accent transition hover:bg-accent/20"
            >
              {item.label}
            </AppLink>
          )}
        </div>
      </div>
      <form
        method="post"
        action={DAILY_REVIEW_PATH}
        data-testid="daily-review-actions"
        className="mt-5 flex flex-wrap gap-2"
      >
        <input type="hidden" name="intent" value="review" />
        <input type="hidden" name="id" value={item.id} />
        {ACTIONS.map(({ action, label, variant }) => (
          <Button
            key={action}
            name="action"
            value={action}
            variant={variant}
            data-testid={`daily-review-${action}`}
            onClick={(event) => onAct(event, item.id, action)}
          >
            {label}
          </Button>
        ))}
      </form>
    </article>
  )
}

function SizeForm({ size }: { size: number }) {
  const id = useId()
  return (
    <Section id="daily-size" title="Highlights a day">
      <form
        method="post"
        action={DAILY_REVIEW_PATH}
        data-testid="daily-review-size-form"
        className="flex flex-wrap items-end gap-3"
      >
        <input type="hidden" name="intent" value="size" />
        <div>
          <label htmlFor={id} className="block text-[13.5px] font-medium text-ink">
            Highlights a day
          </label>
          <select
            id={id}
            name="size"
            defaultValue={String(size)}
            data-testid="daily-review-size"
            className="mt-1.5 h-11 rounded-xl border border-line bg-page px-3 text-[15px] text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15"
          >
            {DAILY_SIZES.map((option) => (
              <option key={option} value={option}>
                {option === 0 ? 'Off' : option}
              </option>
            ))}
          </select>
        </div>
        <Button variant="secondary" data-testid="daily-review-size-save" className="h-11">
          Save
        </Button>
      </form>
      <p className={cn(mutedText, 'mt-3')}>
        A day already under way keeps its highlights; a new number counts from tomorrow.
      </p>
    </Section>
  )
}
