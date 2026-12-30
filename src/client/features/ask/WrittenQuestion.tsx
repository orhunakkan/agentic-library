import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { Check, X } from 'lucide-react'
import { type FormEvent, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react'
import { cn } from '~/client/lib/cn'
import { useOnline } from '~/client/lib/use-online'
import { BLANK_GAP } from '~/shared/ask/events'
import type { ThreadWritten } from '~/shared/ask/thread'
import { type AiProvider, providerName } from '~/shared/lib/ai-models'
import { GIVEN_BLANK_CHARS, GIVEN_SHORT_CHARS } from '~/shared/quizzes/contract'
import type { Marking } from '../quizzes/use-quiz-marks'
import { AnswerText } from './AnswerText'
import { failureMessage } from './ask-problems'
import { verdict } from './study'

const smallButton =
  'inline-flex min-h-9 items-center rounded-full border border-r-line px-3.5 text-[13px] font-medium transition hover:border-r-accent/60 disabled:opacity-50'

const quietButton =
  'inline-flex min-h-9 items-center rounded-full px-3 text-[13px] text-r-muted transition hover:bg-r-line/60 eink:hover:bg-transparent hover:text-r-ink'

const answerBox =
  'w-full rounded-lg border border-r-line bg-r-paper px-3 py-2 text-[16px] leading-snug text-r-ink md:text-[15px]'

/** What the reader can do with a written question, at its place in its quiz. */
export interface WrittenActions {
  check: (text: string) => void
  dontKnow: () => void
  retry: () => void
  markAs: (right: boolean) => void
}

/** Why a short answer has no mark: what stopped it, or nothing known, as after a reload. */
function unmarkedText(
  marking: Exclude<Marking, 'marking'> | null,
  online: boolean,
  provider: AiProvider,
  locale: string,
): MessageDescriptor {
  if (marking?.problem === 'offline' || (!marking && !online))
    return msg`You’re offline, so your answer can’t be marked.`
  if (!marking) return msg`Your answer hasn’t been marked yet.`
  if (marking.problem === 'bad_format') return msg`The marking didn’t come back in a form Folio can read.`
  return failureMessage(marking.problem, marking.retryAt, null, provider, locale)
}

/** A blank's sentence, its gap read out as "blank" rather than as four underscores. */
function QuestionText({ question }: { question: ThreadWritten }) {
  const { t } = useLingui()
  if (question.kind === 'short') return question.question
  const [before, after] = question.question.split(BLANK_GAP)
  return (
    <>
      {before}
      <span aria-hidden>{BLANK_GAP}</span>
      <span className="sr-only">{t`blank`}</span>
      {after}
    </>
  )
}

/**
 * A fill-in-the-blank or short-answer question: a box to answer in, then the mark. A short answer the model couldn't
 * mark can be sent again or marked by the reader, so a quiz can always be finished.
 */
export function WrittenQuestion({
  n: questionNumber,
  question,
  marking,
  provider,
  actions,
  onSay,
  onNavigate,
  save,
}: {
  n: number
  question: ThreadWritten
  marking: Marking | null
  provider: AiProvider
  actions: WrittenActions
  /** Reads a verdict, or why there is none, to a screen reader. */
  onSay: (text: string) => void
  onNavigate?: () => void
  save: ReactNode
}) {
  const { t, i18n } = useLingui()
  const online = useOnline()
  const result = useRef<HTMLDivElement>(null)
  const { given, right } = question
  const failed = given !== null && right === null && marking !== 'marking'
  const why = t(unmarkedText(marking === 'marking' ? null : marking, online, provider, i18n.locale))

  /** The box and buttons used go away with the answer, so focus moves to what takes their place. */
  const moveFocus = useRef(false)
  useEffect(() => {
    if (given !== null && moveFocus.current) result.current?.focus()
    moveFocus.current = false
  }, [given])

  const before = useRef({ right, marking })
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new mark or a new problem is said
  useEffect(() => {
    const last = before.current
    before.current = { right, marking }
    if (right !== null && right !== last.right)
      onSay([t(verdict(question)), question.markedBy === 'model' ? question.feedback : null].filter(Boolean).join(' '))
    else if (failed && marking && marking !== last.marking) onSay(why)
  }, [right, marking])

  return (
    <fieldset
      className="min-w-0 rounded-xl border border-r-line px-3.5 pt-2 pb-3"
      data-testid="quiz-question"
      data-key={questionNumber}
    >
      <legend className="px-1 text-[14.5px] leading-snug font-medium [overflow-wrap:anywhere]">
        {questionNumber}. <QuestionText question={question} />
      </legend>
      {given === null ? (
        <AnswerForm
          kind={question.kind}
          provider={provider}
          onCheck={(text) => {
            moveFocus.current = true
            actions.check(text)
          }}
          onDontKnow={() => {
            moveFocus.current = true
            actions.dontKnow()
          }}
        />
      ) : (
        <AnswerResult
          question={question}
          marking={marking}
          why={why}
          resultRef={result}
          actions={actions}
          onNavigate={onNavigate}
          save={save}
        />
      )}
    </fieldset>
  )
}

function FailedMarkActions({ onRetry, onMarkAs }: { onRetry: () => void; onMarkAs: (right: boolean) => void }) {
  const { t } = useLingui()
  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={onRetry} data-testid="quiz-mark-retry" className={smallButton}>
        {t`Try again`}
      </button>
      <button type="button" onClick={() => onMarkAs(true)} data-testid="quiz-mark-right" className={smallButton}>
        {t`I got it right`}
      </button>
      <button type="button" onClick={() => onMarkAs(false)} data-testid="quiz-mark-wrong" className={smallButton}>
        {t`I missed it`}
      </button>
    </div>
  )
}

function MarkedDetails({
  question,
  right,
  onMarkAs,
  onNavigate,
  save,
}: {
  question: ThreadWritten
  right: boolean
  onMarkAs: (right: boolean) => void
  onNavigate?: () => void
  save: ReactNode
}) {
  const { t } = useLingui()
  return (
    <>
      <p className="flex items-center gap-1 font-medium" data-testid="quiz-verdict">
        {right ? <Check className="size-3.5" aria-hidden /> : <X className="size-3.5" aria-hidden />}
        {t(verdict(question))}
      </p>
      {question.feedback && <p data-testid="quiz-feedback">{question.feedback}</p>}
      <RightAnswer question={question} />
      <div className="flex gap-1">
        <span className="shrink-0">{t`Why:`}</span>
        <div className="min-w-0 flex-1">
          <AnswerText text={question.why} citations={question.citations} onNavigate={onNavigate} />
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-x-3">
        {save}
        {question.given && (
          <button type="button" onClick={() => onMarkAs(!right)} data-testid="quiz-overrule" className={quietButton}>
            {right ? t`Count it as wrong` : t`Count it as right`}
          </button>
        )}
      </div>
    </>
  )
}

function FailedMarkDetails({
  question,
  why,
  onRetry,
  onMarkAs,
}: {
  question: ThreadWritten
  why: string
  onRetry: () => void
  onMarkAs: (right: boolean) => void
}) {
  return (
    <>
      <p data-testid="quiz-mark-problem">{why}</p>
      <RightAnswer question={question} />
      <FailedMarkActions onRetry={onRetry} onMarkAs={onMarkAs} />
    </>
  )
}

function ResultDetails({
  question,
  marking,
  why,
  onRetry,
  onMarkAs,
  onOverrule,
  onNavigate,
  save,
}: {
  question: ThreadWritten
  marking: Marking | null
  why: string
  onRetry: () => void
  onMarkAs: (right: boolean) => void
  onOverrule: (right: boolean) => void
  onNavigate?: () => void
  save: ReactNode
}) {
  const { t } = useLingui()
  if (question.right !== null) {
    return (
      <MarkedDetails
        question={question}
        right={question.right}
        onMarkAs={onOverrule}
        onNavigate={onNavigate}
        save={save}
      />
    )
  }
  if (marking === 'marking') {
    return (
      <p className="animate-pulse text-r-muted" data-testid="quiz-marking">
        {t`Marking…`}
      </p>
    )
  }
  return <FailedMarkDetails question={question} why={why} onRetry={onRetry} onMarkAs={onMarkAs} />
}

function AnswerResult({
  question,
  marking,
  why,
  resultRef,
  actions,
  onNavigate,
  save,
}: {
  question: ThreadWritten
  marking: Marking | null
  why: string
  resultRef: RefObject<HTMLDivElement | null>
  actions: WrittenActions
  onNavigate?: () => void
  save: ReactNode
}) {
  const { t } = useLingui()
  const { given, right } = question
  const focusResult = () => resultRef.current?.focus()
  return (
    <div ref={resultRef} tabIndex={-1} className="mt-1 space-y-2 text-[14px] leading-relaxed outline-none">
      {given && (
        <p
          data-testid="quiz-given"
          className={cn(
            'rounded-lg border border-r-line px-3 py-2 whitespace-pre-line [overflow-wrap:anywhere]',
            right === true && 'border-emerald-600/60 bg-emerald-600/10',
            right === false && 'border-red-600/50 bg-red-600/10',
          )}
        >
          <span className="block text-[12px] font-medium">{t`Your answer`}</span>
          {given}
        </p>
      )}
      <ResultDetails
        question={question}
        marking={marking}
        why={why}
        onRetry={() => {
          focusResult()
          actions.retry()
        }}
        onMarkAs={(own) => {
          focusResult()
          actions.markAs(own)
        }}
        onOverrule={actions.markAs}
        onNavigate={onNavigate}
        save={save}
      />
    </div>
  )
}

/** What a blank accepts, or what a short question expects and the points a right answer makes. */
function RightAnswer({ question }: { question: ThreadWritten }) {
  const { t } = useLingui()
  return (
    <div data-testid="quiz-expected" className="[overflow-wrap:anywhere]">
      <p className="text-[12px] font-medium">{question.kind === 'blank' ? t`Accepted answers` : t`Expected answer`}</p>
      {question.kind === 'blank' ? (
        <p>{question.accepted.join(', ')}</p>
      ) : (
        <>
          <p>{question.expected}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {question.points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function AnswerForm({
  kind,
  provider,
  onCheck,
  onDontKnow,
}: {
  kind: ThreadWritten['kind']
  provider: AiProvider
  onCheck: (text: string) => void
  onDontKnow: () => void
}) {
  const { t } = useLingui()
  const id = useId()
  const [text, setText] = useState('')
  const name = providerName(provider)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (text.trim()) onCheck(text)
  }
  return (
    <form onSubmit={submit} className="mt-1 space-y-2">
      <label htmlFor={id} className="block text-[12.5px] text-r-muted">
        {t`Your answer`}
      </label>
      {kind === 'blank' ? (
        <input
          id={id}
          type="text"
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={GIVEN_BLANK_CHARS}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          data-testid="quiz-blank-input"
          className={answerBox}
        />
      ) : (
        <>
          <textarea
            id={id}
            rows={3}
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={GIVEN_SHORT_CHARS}
            aria-describedby={`${id}-sent`}
            data-testid="quiz-short-input"
            className={`block ${answerBox}`}
          />
          <p id={`${id}-sent`} className="text-[12px] text-r-muted">
            {provider === 'compatible'
              ? t`Your answer is sent to your endpoint to be marked.`
              : t`Your answer is sent to ${name} to be marked.`}
          </p>
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={!text.trim()} data-testid="quiz-check" className={smallButton}>
          {t`Check`}
        </button>
        <button type="button" onClick={onDontKnow} data-testid="quiz-dont-know" className={quietButton}>
          {t`I don’t know`}
        </button>
      </div>
    </form>
  )
}
