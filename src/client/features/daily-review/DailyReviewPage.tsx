import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Link, useRouter } from '@tanstack/react-router'
import { AudioLines, Pause } from 'lucide-react'
import { type MouseEvent, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { AccountPage, Button, mutedText, Notice, Section } from '~/client/features/account/ui'
import { COLOR_MESSAGES } from '~/client/features/highlights/color-names'
import { SWATCH } from '~/client/features/highlights/HighlightPopover'
import { placeLabel } from '~/client/features/highlights/highlight-text'
import { usePlayerIfAny } from '~/client/features/player/player-context'
import type { Status } from '~/client/features/read-aloud/controller'
import { registerReviewSpeech, reviewSpeechData, reviewSpeechKey } from '~/client/features/read-aloud/review-speech'
import { cn } from '~/client/lib/cn'
import {
  DAILY_REVIEW_PATH,
  type DailyReviewItem,
  type DailyReviewState,
  type ReviewAction,
} from '~/shared/daily-review/contract'
import { DAILY_SIZES } from '~/shared/daily-review/pick'
import { reviewHighlight } from './review-client'

type Ready = Extract<DailyReviewState, { state: 'ready' }>

const ACTIONS: { action: ReviewAction; label: MessageDescriptor; variant: 'primary' | 'secondary' }[] = [
  { action: 'keep', label: msg`Keep`, variant: 'primary' },
  { action: 'less', label: msg`Less often`, variant: 'secondary' },
  { action: 'retire', label: msg`Don’t show again`, variant: 'secondary' },
]

/** Said when a highlight isn't in today's review, here and when a plain form finds the same. */
export const MISSING_MESSAGE = msg`That highlight isn’t in today’s review any more. It may have been deleted, or a new day has begun.`

const PROBLEM_MESSAGES = { failed: msg`Couldn’t save that. Try again.`, missing: MISSING_MESSAGE } as const

export function DailyReviewPage({
  state,
  notices,
}: {
  state: Exclude<DailyReviewState, { state: 'signed_out' }>
  notices?: ReactNode
}) {
  const { t } = useLingui()
  return (
    <AccountPage
      eyebrow={t`Highlights`}
      title={t`Daily review`}
      titleTestId="daily-review-title"
      lead={t`A few of your highlights each day, from across your books.`}
    >
      {notices}
      {state.state === 'unavailable' ? (
        <Notice kind="error" data-testid="daily-review-unavailable">
          <Trans>Your daily review couldn’t be read. Try again in a few minutes.</Trans>
        </Notice>
      ) : (
        <ReadyReview state={state} />
      )}
    </AccountPage>
  )
}

/** The ids of the highlights the server says are done today. */
const doneIn = (items: readonly DailyReviewItem[]) => new Set(items.filter((item) => item.done).map((item) => item.id))

function ReviewBody({
  size,
  at,
  total,
  current,
  problem,
  listening,
  doneLine,
  onAct,
}: {
  size: number
  at: number
  total: number
  current: DailyReviewItem | undefined
  problem: 'failed' | 'missing' | null
  listening: { playing: boolean; listen: () => void } | null
  doneLine: RefObject<HTMLParagraphElement | null>
  onAct: (event: MouseEvent<HTMLButtonElement>, id: string, action: ReviewAction) => void
}) {
  const { t } = useLingui()
  if (size === 0) {
    return (
      <p className={cn(mutedText, 'mt-6')} data-testid="daily-review-off">
        <Trans>Daily review is off.</Trans>
      </p>
    )
  }
  if (total === 0) {
    return (
      <p className={cn(mutedText, 'mt-6')} data-testid="daily-review-empty">
        <Trans>
          Highlight passages while you read, and a few will come back here each day.{' '}
          <Link to="/library" className="font-medium text-accent underline-offset-2 hover:underline">
            Go to your library
          </Link>
        </Trans>
      </p>
    )
  }
  return (
    <>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-[14px] font-medium text-muted" data-testid="daily-review-progress">
          {t`${at} of ${total}`}
        </p>
        {listening && current && <ListenButton playing={listening.playing} onListen={listening.listen} />}
      </div>
      {problem && (
        <Notice kind="error" data-testid="daily-review-failed">
          {t(PROBLEM_MESSAGES[problem])}
        </Notice>
      )}
      {current ? (
        <ReviewCard item={current} onAct={onAct} />
      ) : (
        <p
          ref={doneLine}
          tabIndex={-1}
          className="mt-4 font-display text-[22px] font-bold tracking-[-0.02em] text-ink outline-none"
          data-testid="daily-review-done"
        >
          <Trans>That’s today’s review. More tomorrow.</Trans>
        </p>
      )}
    </>
  )
}

function ReadyReview({ state }: { state: Ready }) {
  const [done, setDone] = useState(() => doneIn(state.items))
  const router = useRouter()
  /** Why the last save didn't happen: it failed, or the highlight isn't in today's review (deleted, or a new day). */
  const [problem, setProblem] = useState<'failed' | 'missing' | null>(null)
  const saving = useRef(false)
  /** Set by a save, so the end of the day takes focus from the button that went with the last highlight. */
  const saved = useRef(false)
  const doneLine = useRef<HTMLParagraphElement>(null)
  /** A new state from the server, after a reload or a plain form, starts from what it says is done. */
  useEffect(() => {
    setDone(doneIn(state.items))
  }, [state])

  const total = state.items.length
  const at = Math.min(done.size + 1, total)
  const listening = useReviewListen(state.day, state.items, done)
  const followed = listening?.reading && !done.has(listening.reading) ? listening.reading : null
  const current = state.items.find((item) => item.id === followed) ?? state.items.find((item) => !done.has(item.id))

  useEffect(() => {
    if (!current && saved.current) doneLine.current?.focus()
  }, [current])

  async function act(event: MouseEvent<HTMLButtonElement>, id: string, action: ReviewAction) {
    event.preventDefault()
    if (saving.current) return
    saving.current = true
    const result = await reviewHighlight(id, action)
    saving.current = false
    if (!result.ok) {
      const missing = result.problem === 'not_found'
      setProblem(missing ? 'missing' : 'failed')
      if (missing) void router.invalidate()
      return
    }
    setProblem(null)
    saved.current = true
    setDone((before) => new Set(before).add(id))
    listening?.moveOn(id)
  }

  return (
    <>
      <ReviewBody
        size={state.size}
        at={at}
        total={total}
        current={current}
        problem={problem}
        listening={listening}
        doneLine={doneLine}
        onAct={act}
      />
      <SizeForm size={state.size} />
    </>
  )
}

/** Where read aloud is in the review: the highlights it reads, and while it is on one of them, which. */
const FOLLOWED: readonly Status[] = ['loading', 'playing', 'paused']

const reviewPage = (index: number) => ({ chapter: 'review', page: index + 1 })

/**
 * Listen for the day's highlights not yet done, with the device's or Folio's voices: read aloud reads them from memory
 * under the day's key, a page each, and the page shows the one being read. Null where the page has no player that
 * can read aloud.
 */
function useReviewListen(day: string, items: readonly DailyReviewItem[], done: ReadonlySet<string>) {
  const { i18n } = useLingui()
  const readAloud = usePlayerIfAny()?.readAloud ?? null
  const [queue, setQueue] = useState<string[] | null>(null)
  if (!readAloud?.supported) return null
  const key = reviewSpeechKey(day)
  const here = queue !== null && readAloud.book?.slug === key
  const index = here && readAloud.page && FOLLOWED.includes(readAloud.status) ? readAloud.page.index : null
  const reading = queue && index !== null ? (queue[index] ?? null) : null

  /** The next highlight in the queue after the one being read that isn't done, leaving out `also`; -1 for none. */
  const nextAfter = (from: number, also: string | null = null) =>
    queue ? queue.findIndex((id, i) => i > from && id !== also && !done.has(id)) : -1

  const listen = () => {
    if (here && index !== null) {
      readAloud.setFollowing(true)
      if (!reading || !done.has(reading)) {
        readAloud.toggle()
        return
      }
      /** Paused on a highlight done since: go on from the next one not done, as the page shows it. */
      const next = nextAfter(index)
      if (next !== -1) {
        readAloud.start(key, { kind: 'page', chapter: 0, position: reviewPage(next) })
        return
      }
    }
    const left = items.filter((item) => !done.has(item.id))
    registerReviewSpeech(key, reviewSpeechData(day, left, navigator.language, i18n))
    setQueue(left.map((item) => item.id))
    readAloud.start(key, { kind: 'page', chapter: 0, position: reviewPage(0) })
  }

  /** After the highlight being read is done, the voice goes on to the next one not done, or stops at the end. */
  const moveOn = (id: string) => {
    if (index === null || id !== reading || readAloud.status === 'paused') return
    const next = nextAfter(index, id)
    if (next === -1) readAloud.pause()
    else readAloud.start(key, { kind: 'page', chapter: 0, position: reviewPage(next) })
  }

  const playing = here && (readAloud.status === 'playing' || readAloud.status === 'loading')
  return { playing, reading, listen, moveOn }
}

function ListenButton({ playing, onListen }: { playing: boolean; onListen: () => void }) {
  const { t } = useLingui()
  return (
    <button
      type="button"
      onClick={onListen}
      aria-pressed={playing}
      data-testid="daily-review-listen"
      className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface px-4 text-[14.5px] font-semibold text-ink transition hover:border-accent-line hover:bg-panel"
    >
      {playing ? <Pause className="size-4" aria-hidden /> : <AudioLines className="size-4" aria-hidden />}
      {playing ? t`Pause` : t`Listen`}
    </button>
  )
}

function ReviewCard({
  item,
  onAct,
}: {
  item: DailyReviewItem
  onAct: (event: MouseEvent<HTMLButtonElement>, id: string, action: ReviewAction) => void
}) {
  const { t, i18n } = useLingui()
  const { title } = item.book
  const colour = t(COLOR_MESSAGES[item.color])
  return (
    <article
      className="mt-4 rounded-[22px] border border-line bg-surface p-5 md:p-6"
      data-testid="daily-review-item"
      data-key={item.id}
      aria-label={title ? t`From ${title}` : t`A highlight`}
    >
      <div className="flex gap-3">
        <span aria-hidden className={cn('w-1 shrink-0 rounded-full eink:bg-r-ink', SWATCH[item.color])} />
        <div className="min-w-0 flex-1">
          <span className="sr-only">{t`${colour} highlight:`} </span>
          <blockquote className="font-serif text-[18px] leading-relaxed whitespace-pre-line text-ink [overflow-wrap:anywhere]">
            {item.text}
          </blockquote>
          {item.note && (
            <p
              className="mt-3 leading-relaxed whitespace-pre-line text-muted [overflow-wrap:anywhere]"
              data-testid="daily-review-note"
            >
              <span className="sr-only">{t`Note:`} </span>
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
              {item.label && placeLabel(i18n, item.label)}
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
            {t(label)}
          </Button>
        ))}
      </form>
    </article>
  )
}

function SizeForm({ size }: { size: number }) {
  const { t } = useLingui()
  const id = useId()
  return (
    <Section id="daily-size" title={t`Highlights a day`}>
      <form
        method="post"
        action={DAILY_REVIEW_PATH}
        data-testid="daily-review-size-form"
        className="flex flex-wrap items-end gap-3"
      >
        <input type="hidden" name="intent" value="size" />
        <div>
          <label htmlFor={id} className="block text-[13.5px] font-medium text-ink">
            <Trans>Highlights a day</Trans>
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
                {option === 0 ? t`Off` : option}
              </option>
            ))}
          </select>
        </div>
        <Button variant="secondary" data-testid="daily-review-size-save" className="h-11">
          <Trans>Save</Trans>
        </Button>
      </form>
      <p className={cn(mutedText, 'mt-3')}>
        <Trans>A day already under way keeps its highlights; a new number counts from tomorrow.</Trans>
      </p>
    </Section>
  )
}
