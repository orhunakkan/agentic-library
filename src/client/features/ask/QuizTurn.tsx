import { Trans, useLingui } from '@lingui/react/macro'
import { Check, X } from 'lucide-react'
import { useState } from 'react'
import { cn } from '~/client/lib/cn'
import type { ThreadChoice, ThreadQuestion, ThreadStudy } from '~/shared/ask/thread'
import type { AiProvider } from '~/shared/lib/ai-models'
import { ReportAnswer } from '../ai-reports/ReportAnswer'
import type { QuizMarks } from '../quizzes/use-quiz-marks'
import { AnswerText } from './AnswerText'
import { SaveCardButton, useCardSaves } from './SaveCardButton'
import { cardFromQuestion, letter, score, scoreLine, studyHeading, studyReport, verdict } from './study'
import { WrittenQuestion } from './WrittenQuestion'

const quizButton =
  'inline-flex h-10 items-center rounded-full border border-r-line px-4 text-[13.5px] font-medium transition hover:border-r-accent/60 disabled:opacity-50'

/** The mark beside a picked question's right answer, and beside the reader's own when it is wrong. */
const answerMark = 'inline-flex shrink-0 items-center gap-1 text-[12px] font-medium'

export function QuizTurn({
  study,
  bookSlug,
  busy,
  marks,
  provider,
  onPick,
  onNewQuiz,
  onFollowUp,
  onGuide,
  onNavigate,
}: {
  study: Extract<ThreadStudy, { kind: 'quiz' }>
  bookSlug: string
  busy: boolean
  /** Answers and marks the written questions. */
  marks: QuizMarks
  /** Who a short answer is sent to. */
  provider: AiProvider
  onPick: (question: number, choice: number) => void
  /** Asks another quiz; left out where there is no page to ask one from. */
  onNewQuiz?: () => void
  /** Asks a new quiz on what the reader missed in this one, once its result is saved. */
  onFollowUp?: (resultId: string) => void
  /** Writes a study guide from what the reader missed in this book, offered with `onFollowUp`. */
  onGuide?: () => void
  onNavigate?: () => void
}) {
  const { t } = useLingui()
  const saves = useCardSaves(study.questions.length)
  /** Counted, so the same words twice, as two right answers, are read out twice. */
  const [said, setSaid] = useState({ text: '', count: 0 })
  const say = (text: string) => setSaid((last) => ({ text, count: last.count + 1 }))
  /** A quiz with written questions always has one: those from before results were kept had multiple choice alone. */
  const resultId = study.resultId ?? ''
  const quizScore = score(study)
  const followUpOf = study.saved && quizScore.right < quizScore.total ? study.resultId : undefined
  const saveButton = (question: ThreadQuestion, i: number) => (
    <SaveCardButton
      state={saves.states[i] ?? { state: 'idle' }}
      label={t`Save as flashcard`}
      onSave={() => {
        const { front, back, source } = cardFromQuestion(question)
        void saves.save(i, { book: bookSlug, front, back, position: source.position, origin: 'quiz' })
      }}
    />
  )
  return (
    <li className="space-y-4">
      <p className="text-[13.5px] font-medium text-r-muted" data-testid="quiz-heading">
        {t(studyHeading(study))}
      </p>
      {study.questions.map((question, i) => {
        const save = saveButton(question, i)
        return question.kind ? (
          <WrittenQuestion
            // biome-ignore lint/suspicious/noArrayIndexKey: the questions never move; the index is the question's number
            key={i}
            n={i + 1}
            question={question}
            marking={marks.markingOf(resultId, i)}
            provider={provider}
            actions={{
              check: (text) => marks.check(resultId, i, text),
              dontKnow: () => marks.dontKnow(resultId, i),
              retry: () => marks.retry(resultId, i),
              markAs: (right) => marks.markAs(resultId, i, right),
            }}
            onSay={say}
            onNavigate={onNavigate}
            save={save}
          />
        ) : (
          <Question
            // biome-ignore lint/suspicious/noArrayIndexKey: the questions never move; the index is the question's number
            key={i}
            n={i + 1}
            question={question}
            onPick={(choice) => {
              onPick(i, choice)
              say(t(verdict({ ...question, picked: choice })))
            }}
            onNavigate={onNavigate}
            save={save}
          />
        )
      })}
      {quizScore.done && (
        <QuizScoreBar
          study={study}
          followUpOf={followUpOf}
          busy={busy}
          onNewQuiz={onNewQuiz}
          onFollowUp={onFollowUp}
          onGuide={onGuide}
        />
      )}
      <ReportAnswer surface="quiz" text={studyReport(study)} />
      <p className="sr-only" aria-live="polite" data-testid="quiz-status">
        <span key={said.count}>{said.text}</span>
      </p>
    </li>
  )
}

function QuizScoreBar({
  study,
  followUpOf,
  busy,
  onNewQuiz,
  onFollowUp,
  onGuide,
}: {
  study: Extract<ThreadStudy, { kind: 'quiz' }>
  followUpOf: string | undefined
  busy: boolean
  onNewQuiz?: () => void
  onFollowUp?: (resultId: string) => void
  onGuide?: () => void
}) {
  const { t } = useLingui()
  return (
    <div className="flex flex-wrap items-center gap-3 text-[14.5px]">
      <p className="font-medium" data-testid="quiz-score">
        {t(scoreLine(study))}
      </p>
      {study.saved && (
        <p className="text-[13px] text-r-muted" data-testid="quiz-saved">
          <Trans>Saved to your quiz results.</Trans>
        </p>
      )}
      {onNewQuiz && (
        <button type="button" onClick={onNewQuiz} disabled={busy} data-testid="quiz-new" className={quizButton}>
          {t`New quiz`}
        </button>
      )}
      {followUpOf && onFollowUp && (
        <button
          type="button"
          onClick={() => onFollowUp(followUpOf)}
          disabled={busy}
          data-testid="quiz-follow-up"
          className={quizButton}
        >
          {t`Quiz me on what I missed`}
        </button>
      )}
      {followUpOf && onGuide && (
        <button type="button" onClick={onGuide} disabled={busy} data-testid="quiz-guide" className={quizButton}>
          {t`Write a study guide`}
        </button>
      )}
    </div>
  )
}

function Question({
  n: questionNumber,
  question,
  onPick,
  onNavigate,
  save,
}: {
  n: number
  question: ThreadChoice
  onPick: (choice: number) => void
  onNavigate?: () => void
  save: React.ReactNode
}) {
  const { t } = useLingui()
  const answered = question.picked !== null
  return (
    <fieldset
      className="min-w-0 rounded-xl border border-r-line px-3.5 pt-2 pb-3"
      data-testid="quiz-question"
      data-key={questionNumber}
    >
      <legend className="px-1 text-[14.5px] leading-snug font-medium [overflow-wrap:anywhere]">
        {questionNumber}. {question.question}
      </legend>
      <div className="mt-1 space-y-1.5">
        {question.choices.map((choice, j) => {
          const right = answered && j === question.answer
          const wrong = answered && j === question.picked && j !== question.answer
          return (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: four fixed choices, A to D
              key={j}
              type="button"
              disabled={answered}
              onClick={() => onPick(j)}
              data-testid="quiz-choice"
              data-key={j}
              className={cn(
                'flex w-full items-start gap-2.5 rounded-lg border border-r-line px-3 py-2 text-left text-[14px] leading-snug transition enabled:hover:border-r-accent/60',
                right && 'border-emerald-600/60 bg-emerald-600/10',
                wrong && 'border-red-600/50 bg-red-600/10',
              )}
            >
              <span className="w-4 shrink-0 font-semibold">{letter(j)}</span>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{choice}</span>
              {right && (
                <span className={answerMark} data-testid="quiz-right-answer">
                  <Check className="size-3.5" aria-hidden />
                  {t`Right answer`}
                </span>
              )}
              {wrong && (
                <span className={answerMark} data-testid="quiz-your-answer">
                  <X className="size-3.5" aria-hidden />
                  {t`Your answer`}
                </span>
              )}
            </button>
          )
        })}
      </div>
      {answered && (
        <div className="mt-2.5 text-[14px] leading-relaxed">
          <p className="font-medium" data-testid="quiz-verdict">
            {t(verdict(question))}
          </p>
          <div className="mt-1 flex gap-1">
            <span className="shrink-0">{t`Why:`}</span>
            <div className="min-w-0 flex-1">
              <AnswerText text={question.why} citations={question.citations} onNavigate={onNavigate} />
            </div>
          </div>
          {save}
        </div>
      )}
    </fieldset>
  )
}
