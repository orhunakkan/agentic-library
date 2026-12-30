import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { type KeyboardEvent, type RefObject, useEffect, useRef, useState } from 'react'
import { Button } from '~/client/features/account/ui'
import { useMounted } from '~/client/lib/use-mounted'
import type { FlashcardView } from '~/shared/flashcards/contract'
import type { ReviewResult } from '~/shared/flashcards/schedule'
import { formatNumber } from '~/shared/i18n/intl-format'
import { nextDueLine } from './dates'
import { REVIEW_PROBLEM } from './flashcard-problems'
import { reviewCard } from './flashcards-client'
import { currentCard, grade, isFinished, progress, type ReviewQueue, startQueue, withoutCard } from './review-queue'

const soonest = (cards: readonly FlashcardView[]) =>
  cards.reduce<string | null>((min, c) => (min === null || c.dueAt < min ? c.dueAt : min), null)

const gradeButton =
  'inline-flex h-12 w-full items-center justify-center rounded-xl border px-4 text-[15px] font-semibold transition disabled:opacity-50'
const plain = 'border-line text-ink hover:bg-panel/60'

/** The four grades, in Anki's words and order, each on its number key. */
const GRADES: readonly { grade: ReviewResult; label: MessageDescriptor; key: string; look: string }[] = [
  { grade: 'again', label: msg`Again`, key: '1', look: plain },
  { grade: 'hard', label: msg`Hard`, key: '2', look: plain },
  {
    grade: 'good',
    label: msg`Good`,
    key: '3',
    look: 'border-transparent bg-accent-fill text-on-accent hover:brightness-105',
  },
  { grade: 'easy', label: msg`Easy`, key: '4', look: 'border-accent-line text-accent hover:bg-accent/10' },
]

function ActiveReviewCard({
  queue,
  card,
  shown,
  sending,
  failed,
  frontRef,
  answerRef,
  onShowAnswer,
  onGrade,
}: {
  queue: ReviewQueue
  card: FlashcardView
  shown: boolean
  sending: ReviewResult | null
  failed: ReviewResult | null
  frontRef: RefObject<HTMLParagraphElement | null>
  answerRef: RefObject<HTMLParagraphElement | null>
  onShowAnswer: () => void
  onGrade: (result: ReviewResult) => void
}) {
  const { t } = useLingui()
  return (
    <div className="space-y-4">
      <p className="text-[13px] font-medium text-muted" aria-live="polite" data-testid="review-progress">
        {t(progress(queue))}
      </p>
      <p
        ref={frontRef}
        tabIndex={-1}
        data-testid="review-front"
        className="font-display text-[20px] leading-snug font-semibold text-ink outline-none [overflow-wrap:anywhere]"
      >
        {card.front}
      </p>
      {shown ? (
        <>
          <p
            ref={answerRef}
            tabIndex={-1}
            data-testid="review-answer"
            className="border-t border-line pt-4 text-[15.5px] leading-relaxed whitespace-pre-line text-ink outline-none [overflow-wrap:anywhere]"
          >
            <span className="sr-only">{t`Answer:`} </span>
            {card.back}
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {GRADES.map(({ grade: result, label, look }) => (
              <button
                key={result}
                type="button"
                onClick={() => onGrade(result)}
                disabled={sending !== null}
                data-testid={`review-${result}`}
                className={`${gradeButton} ${look}`}
              >
                {t(label)}
              </button>
            ))}
          </div>
          {failed && (
            <div
              role="alert"
              data-testid="review-error"
              className="flex flex-wrap items-center gap-3 text-[14px] text-ink"
            >
              <p>{t(REVIEW_PROBLEM)}</p>
              <button
                type="button"
                onClick={() => onGrade(failed)}
                data-testid="review-retry"
                className="inline-flex h-10 items-center rounded-full border border-line px-4 text-[13.5px] font-medium hover:bg-panel/60"
              >
                <Trans>Retry</Trans>
              </button>
            </div>
          )}
        </>
      ) : (
        <Button type="button" onClick={onShowAnswer} data-testid="review-show-answer">
          <Trans>Show answer</Trans>
        </Button>
      )}
      <p className="hidden text-[12.5px] text-muted min-[900px]:block">
        <Trans>Space shows the answer · 1 Again · 2 Hard · 3 Good · 4 Easy</Trans>
      </p>
    </div>
  )
}

function ReviewFinished({
  cards,
  endRef,
}: {
  cards: readonly FlashcardView[]
  endRef: RefObject<HTMLParagraphElement | null>
}) {
  const { t, i18n } = useLingui()
  return (
    <div className="space-y-4 text-[14.5px]">
      <p
        ref={endRef}
        tabIndex={-1}
        className="text-ink outline-none"
        suppressHydrationWarning
        data-testid="review-finished"
      >
        {t(nextDueLine(soonest(cards), new Date(), true, i18n.locale))}
      </p>
      <Link
        to="/account/flashcards"
        data-testid="review-back"
        className="font-medium text-accent underline-offset-2 hover:underline"
      >
        <Trans>Back to all books</Trans>
      </Link>
    </div>
  )
}

function ReviewIdle({
  live,
  cards,
  onStart,
}: {
  live: readonly FlashcardView[]
  cards: readonly FlashcardView[]
  onStart: () => void
}) {
  const { t, i18n } = useLingui()
  if (live.length === 0) {
    return (
      <p className="text-[14.5px] text-muted" suppressHydrationWarning data-testid="review-next-due">
        {t(nextDueLine(soonest(cards), new Date(), false, i18n.locale))}
      </p>
    )
  }
  const dueCount = formatNumber(i18n.locale, live.length)
  return (
    <Button type="button" data-testid="review-start" onClick={onStart}>
      {t`Start review (${dueCount})`}
    </Button>
  )
}

function ReviewBody({
  hydrated,
  finished,
  queue,
  card,
  live,
  cards,
  shown,
  sending,
  failed,
  frontRef,
  answerRef,
  endRef,
  onStart,
  onShowAnswer,
  onGrade,
}: {
  hydrated: boolean
  finished: boolean
  queue: ReviewQueue | null
  card: FlashcardView | null
  live: readonly FlashcardView[]
  cards: readonly FlashcardView[]
  shown: boolean
  sending: ReviewResult | null
  failed: ReviewResult | null
  frontRef: RefObject<HTMLParagraphElement | null>
  answerRef: RefObject<HTMLParagraphElement | null>
  endRef: RefObject<HTMLParagraphElement | null>
  onStart: () => void
  onShowAnswer: () => void
  onGrade: (result: ReviewResult) => void
}) {
  if (!hydrated) {
    return (
      <p className="text-[14.5px] text-muted" data-testid="review-needs-js">
        <Trans>Reviewing needs JavaScript.</Trans>
      </p>
    )
  }
  if (finished) return <ReviewFinished cards={cards} endRef={endRef} />
  if (!queue || !card) return <ReviewIdle live={live} cards={cards} onStart={onStart} />
  return (
    <ActiveReviewCard
      queue={queue}
      card={card}
      shown={shown}
      sending={sending}
      failed={failed}
      frontRef={frontRef}
      answerRef={answerRef}
      onShowAnswer={onShowAnswer}
      onGrade={onGrade}
    />
  )
}

export function ReviewSession({
  due,
  cards,
  deleted,
  onGraded,
}: {
  due: FlashcardView[]
  cards: FlashcardView[]
  deleted: string[]
  onGraded: (card: FlashcardView) => void
}) {
  const hydrated = useMounted()
  const [queue, setQueue] = useState<ReviewQueue | null>(null)
  const [shown, setShown] = useState(false)
  const [sending, setSending] = useState<ReviewResult | null>(null)
  const [failed, setFailed] = useState<ReviewResult | null>(null)
  const front = useRef<HTMLParagraphElement>(null)
  const answer = useRef<HTMLParagraphElement>(null)
  const end = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    setQueue((q) => (q ? deleted.reduce(withoutCard, q) : q))
  }, [deleted])

  const live = due.filter((c) => !deleted.includes(c.id))
  const card = queue ? currentCard(queue) : null
  const finished = queue !== null && isFinished(queue)

  // biome-ignore lint/correctness/useExhaustiveDependencies: moves focus on each change of card, answer or end
  useEffect(() => {
    if (!queue) return
    if (finished) end.current?.focus()
    else if (shown) answer.current?.focus()
    else front.current?.focus()
  }, [queue?.at, shown, finished])

  const send = async (result: ReviewResult) => {
    if (!queue || !card || sending) return
    setSending(result)
    setFailed(null)
    const answered = await reviewCard(card.id, result)
    setSending(null)
    if (!answered.ok) {
      setFailed(result)
      return
    }
    onGraded(answered.value)
    setQueue(grade(queue, result, answered.value))
    setShown(false)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!card || event.altKey || event.ctrlKey || event.metaKey) return
    const onControl = event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement
    if (event.key === ' ' && !shown && !onControl) {
      event.preventDefault()
      setShown(true)
    } else if (shown) {
      const keyed = GRADES.find((g) => g.key === event.key)
      if (!keyed) return
      event.preventDefault()
      void send(keyed.grade)
    }
  }

  const start = () => {
    setQueue(startQueue(live))
    setShown(false)
  }

  return (
    <section
      aria-labelledby="review-title"
      onKeyDown={onKeyDown}
      className="mt-8 rounded-[22px] border border-line bg-surface p-5 md:p-6"
    >
      <h2 id="review-title" className="mb-4 font-display text-[22px] font-bold tracking-[-0.02em] text-ink">
        <Trans>Review</Trans>
      </h2>
      <ReviewBody
        hydrated={hydrated}
        finished={finished}
        queue={queue}
        card={card}
        live={live}
        cards={cards}
        shown={shown}
        sending={sending}
        failed={failed}
        frontRef={front}
        answerRef={answer}
        endRef={end}
        onStart={start}
        onShowAnswer={() => setShown(true)}
        onGrade={(result) => void send(result)}
      />
    </section>
  )
}
