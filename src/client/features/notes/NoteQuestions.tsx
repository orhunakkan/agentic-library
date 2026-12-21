import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useId, useRef } from 'react'
import { Button } from '~/client/features/account/ui'
import { ReportAnswer } from '~/client/features/ai-reports/ReportAnswer'
import { focusIsFree } from '~/client/features/highlights/NoteEditor'
import { NOTE_QUESTION_MAX } from '~/shared/notes/limits'
import { CopyButton } from './CopyButton'

/** A question answered while the note is open: kept here alone, and gone once the note is left. */
export interface AnsweredQuestion {
  question: string
  answer: string
  /** The pages the answer came from, by id, so a page that moved or went since is still told apart. */
  pageIds: string[]
}

/** The box a question about the note is asked in. Nothing is sent until Ask is pressed, or Ctrl or ⌘ with Enter. */
export function AskForm({
  question,
  busy,
  answers,
  onQuestion,
  onAsk,
}: {
  question: string
  /** Whether a task is under way, which the question waits for. */
  busy: boolean
  /** How many questions are answered: each answer empties the box and gives it focus, for the next. */
  answers: number
  onQuestion: (question: string) => void
  onAsk: () => void
}) {
  const { t } = useLingui()
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const seen = useRef(answers)
  const canAsk = !busy && question.trim() !== ''
  /** Ask goes out of use once the box is empty, so a keyboard that pressed it goes on from the box. */
  useEffect(() => {
    if (answers > seen.current && focusIsFree(form.current)) box.current?.focus({ preventScroll: true })
    seen.current = answers
  }, [answers])
  return (
    <form
      ref={form}
      className="mt-5"
      onSubmit={(event) => {
        event.preventDefault()
        if (canAsk) onAsk()
      }}
    >
      <label htmlFor={id} className="block text-[14px] font-medium text-ink">
        {t`Ask about this note`}
      </label>
      <textarea
        ref={box}
        id={id}
        value={question}
        rows={2}
        maxLength={NOTE_QUESTION_MAX}
        onChange={(event) => onQuestion(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
          event.preventDefault()
          if (canAsk) onAsk()
        }}
        className="mt-1.5 block w-full rounded-xl border border-line bg-page px-4 py-3 text-[16px] leading-relaxed text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15"
        data-testid="note-ai-question"
      />
      <Button type="submit" variant="secondary" className="mt-2" disabled={!canAsk} data-testid="note-ai-ask">
        {t`Ask`}
      </Button>
    </form>
  )
}

/**
 * The questions answered since the note was opened, oldest first, each with Copy and a button for every page it used
 * that the note still has. The list is a log, so a screen reader reads each answer as it comes.
 */
export function Answers({
  answered,
  pages,
  onShowPage,
}: {
  answered: readonly AnsweredQuestion[]
  pages: readonly { id: string }[]
  onShowPage: (pageId: string) => void
}) {
  const { t } = useLingui()
  const last = useRef<HTMLElement>(null)
  const seen = useRef(answered.length)
  /** Brings a new answer into view, which a long list of them would leave below the dialog's edge. */
  useEffect(() => {
    if (answered.length > seen.current) last.current?.scrollIntoView({ block: 'nearest' })
    seen.current = answered.length
  }, [answered.length])
  return (
    <div className={answered.length ? 'mt-5' : undefined}>
      <div role="log" aria-label={t`Questions and answers`} className="space-y-3">
        {answered.map(({ question, answer, pageIds }, i) => (
          <article
            // biome-ignore lint/suspicious/noArrayIndexKey: answers are only ever added, at the end
            key={i}
            ref={i === answered.length - 1 ? last : undefined}
            className="rounded-xl border border-line px-3.5 py-2.5"
            data-testid="note-ai-turn"
          >
            <p className="text-[14.5px] leading-snug font-semibold whitespace-pre-wrap [overflow-wrap:anywhere]">
              {question}
            </p>
            <p
              className="mt-1.5 text-[14.5px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]"
              data-testid="note-ai-answer"
            >
              {answer}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {pages.map(({ id }, index) => {
                const number = index + 1
                return (
                  pageIds.includes(id) && (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onShowPage(id)}
                      className="inline-flex h-9 items-center rounded-full border border-line px-3.5 text-[13px] font-medium transition hover:border-accent/60"
                      data-testid="note-ai-turn-page"
                    >
                      {t`Page ${number}`}
                    </button>
                  )
                )
              })}
              <CopyButton text={answer} testId="note-ai-turn-copy" statusTestId="note-ai-turn-copied" />
              <ReportAnswer surface="note" text={answer} site />
            </div>
          </article>
        ))}
      </div>
      {answered.length > 0 && (
        <p className="mt-2 text-[13.5px] text-muted" data-testid="note-ai-turns-kept">
          <Trans>Answers aren’t saved. Copy what you want to keep.</Trans>
        </p>
      )}
    </div>
  )
}
