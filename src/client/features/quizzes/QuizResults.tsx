import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { type ReactNode, type RefObject, useCallback, useEffect, useId, useRef, useState } from 'react'
import { useToast } from '~/client/components/Toast'
import { LocalDate } from '~/client/features/account/ui'
import { pageLabelText } from '~/client/lib/page-label'
import { useOnline } from '~/client/lib/use-online'
import type { PagePosition } from '~/shared/content/position'
import type { QuizChapterView, QuizResultsState, StudyGuideView } from '~/shared/quizzes/contract'
import { ReportAnswer } from '../ai-reports/ReportAnswer'
import { AnswerText } from '../ask/AnswerText'
import { plainAnswer } from '../ask/answer-format'
import { deleteQuizResults, deleteStudyGuide, listQuizResults } from './quiz-results-client'

/**
 * The reader's quiz results in a book, loaded while `enabled` (the panel open, signed in) and online, again when the
 * reader's page or `reloadKey` changes, and emptied when they are deleted. Null until loaded, and when they can't be.
 */
function useQuizResults(
  book: string,
  position: PagePosition,
  { enabled, reloadKey }: { enabled: boolean; reloadKey: number },
) {
  const online = useOnline()
  const [loaded, setLoaded] = useState<{ book: string; state: QuizResultsState } | null>(null)
  const positionRef = useRef(position)
  positionRef.current = position
  const place = JSON.stringify(position)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `place` and `reloadKey` are what ask for the list again
  useEffect(() => {
    if (!enabled || !online) return
    let live = true
    void listQuizResults(book, positionRef.current).then((state) => {
      if (live && state) setLoaded({ book, state })
    })
    return () => {
      live = false
    }
  }, [book, place, enabled, online, reloadKey])

  /** Deletes the book's results, and its study guide with them; answers whether it did. */
  const remove = useCallback(async () => {
    const deleted = await deleteQuizResults(book)
    if (deleted.ok) setLoaded({ book, state: { state: 'ready', chapters: [], guide: null } })
    return deleted.ok
  }, [book])

  /** Deletes the study guide alone; answers whether it did. */
  const removeGuide = useCallback(async () => {
    const deleted = await deleteStudyGuide(book)
    if (deleted.ok)
      setLoaded((known) =>
        known?.book === book && known.state.state === 'ready'
          ? { book, state: { ...known.state, guide: null } }
          : known,
      )
    return deleted.ok
  }, [book])

  return { state: enabled && loaded?.book === book ? loaded.state : null, remove, removeGuide }
}

/** A latest score under this share of right answers marks the chapter "Worth another look". */
export const WEAK_SCORE = 0.6

export const isWeak = (chapter: QuizChapterView) => chapter.latest.correct / chapter.latest.total < WEAK_SCORE

/**
 * "Chapter 3: The Ball", or "Chapter 3" alone when the title says no more than that. The book's own title is in the
 * book's language, so it's compared with the English "Chapter 3".
 */
export function chapterName(chapter: Pick<QuizChapterView, 'chapterIndex' | 'chapterTitle'>): MessageDescriptor {
  const number = chapter.chapterIndex + 1
  const title = chapter.chapterTitle.trim()
  return title && title.toLowerCase() !== `chapter ${number}`
    ? msg`Chapter ${number}: ${title}`
    : msg`Chapter ${number}`
}

/** "3 of 5 right", and the number of tries when there was more than one. */
export function scoreText(chapter: QuizChapterView): MessageDescriptor {
  const { correct, total } = chapter.latest
  const { attempts } = chapter
  if (attempts <= 1) return msg`${correct} of ${total} right`
  return msg`${plural(attempts, { one: `${correct} of ${total} right · # try`, other: `${correct} of ${total} right · # tries` })}`
}

const textButton =
  'inline-flex min-h-9 items-center rounded-full px-3 text-[13px] text-r-muted transition hover:bg-r-line/60 eink:hover:bg-transparent hover:text-r-ink'

const actionButton =
  'inline-flex min-h-9 items-center rounded-full px-3 text-[13px] font-medium text-r-accent transition hover:bg-r-line/60 eink:hover:bg-transparent disabled:opacity-50'

/**
 * A delete that asks first: whether it is asking, the refs for its delete and Cancel buttons, and what they do. Focus
 * goes to Cancel as it asks, and back to the delete button when nothing was deleted; once something was, what it
 * belonged to is gone. `onDelete` deletes, and answers whether it did.
 */
export function useAskedDelete(onDelete: () => Promise<boolean>) {
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const deleteButton = useRef<HTMLButtonElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const asked = useRef(false)

  useEffect(() => {
    if (confirming) cancelButton.current?.focus()
    else if (asked.current) deleteButton.current?.focus()
  }, [confirming])

  return {
    confirming,
    deleting,
    deleteButton,
    cancelButton,
    askFirst: () => {
      asked.current = true
      setConfirming(true)
    },
    cancel: () => setConfirming(false),
    confirm: async () => {
      setDeleting(true)
      const deleted = await onDelete()
      setDeleting(false)
      asked.current = !deleted
      setConfirming(false)
    },
  }
}

/** The confirming step of a delete that asks first: the question, Delete, and Cancel (which takes focus first). */
export function ConfirmDeleteFieldset({
  question,
  confirmLabel,
  testId,
  deleting,
  cancelButton,
  onConfirm,
  onCancel,
  className = 'space-y-2 rounded-xl border border-r-line px-3.5 py-2.5 text-[13.5px]',
  cancelClassName = textButton,
}: {
  question: ReactNode
  confirmLabel?: string
  testId: string
  deleting: boolean
  cancelButton: RefObject<HTMLButtonElement | null>
  onConfirm: () => void
  onCancel: () => void
  className?: string
  cancelClassName?: string
}) {
  const { t } = useLingui()
  return (
    <fieldset className={className}>
      <legend className="float-left mb-2 w-full">{question}</legend>
      <div className="clear-both flex gap-2">
        <button
          type="button"
          onClick={onConfirm}
          disabled={deleting}
          data-testid={`${testId}-confirm`}
          className="inline-flex min-h-9 items-center rounded-full bg-r-accent px-3.5 text-[13px] font-semibold text-r-paper transition hover:brightness-105 disabled:opacity-50"
        >
          {confirmLabel ?? t`Delete`}
        </button>
        <button
          type="button"
          ref={cancelButton}
          onClick={onCancel}
          data-testid={`${testId}-cancel`}
          className={cancelClassName}
        >
          {t`Cancel`}
        </button>
      </div>
    </fieldset>
  )
}

/** A delete that asks first: its button, then the question with Delete and Cancel in its place. */
function AskedDelete({
  label,
  question,
  testId,
  onDelete,
}: {
  label: string
  question: string
  testId: string
  onDelete: () => Promise<boolean>
}) {
  const { confirming, deleting, deleteButton, cancelButton, askFirst, cancel, confirm } = useAskedDelete(onDelete)

  if (!confirming)
    return (
      <button
        type="button"
        ref={deleteButton}
        onClick={askFirst}
        data-testid={testId}
        className={`-ml-3 ${textButton}`}
      >
        {label}
      </button>
    )
  return (
    <ConfirmDeleteFieldset
      question={question}
      testId={testId}
      deleting={deleting}
      cancelButton={cancelButton}
      onConfirm={() => void confirm()}
      onCancel={cancel}
    />
  )
}

/** The study guide kept for the book, folded: its text, whether it is out of date, and what to do with it. */
function StudyGuide({
  guide,
  write,
  onDelete,
  onNavigate,
}: {
  guide: StudyGuideView
  /** The button that writes it again, when there is something to write it from. */
  write: ReactNode
  onDelete: () => Promise<boolean>
  onNavigate?: () => void
}) {
  const { t, i18n } = useLingui()
  const toast = useToast()
  const place = guide.label === null ? null : pageLabelText(i18n, guide.label)
  const date = <LocalDate iso={guide.createdAt} />
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(plainAnswer(guide.text).replace(/\*\*(.+?)\*\*/g, '$1'))
      toast(t`Study guide copied`)
    } catch {
      toast(t`Couldn’t copy the study guide`)
    }
  }
  return (
    <details className="rounded-xl border border-r-line px-3.5 py-2.5" data-testid="ask-guide">
      <summary className="cursor-pointer text-[14px] leading-snug">
        {place === null ? (
          <Trans>Study guide, {date}</Trans>
        ) : (
          <Trans>
            Study guide, up to {place}, {date}
          </Trans>
        )}
      </summary>
      <div className="mt-2 space-y-2.5">
        <div data-testid="ask-guide-text">
          <AnswerText text={guide.text} citations={guide.citations} onNavigate={onNavigate} />
        </div>
        {guide.outdated && (
          <p className="text-[12.5px] text-r-muted" data-testid="ask-guide-outdated">
            {t`New quiz results since this was written.`}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-1">
          {write}
          <button type="button" onClick={() => void copy()} data-testid="ask-guide-copy" className={textButton}>
            {t`Copy`}
          </button>
          <ReportAnswer surface="guide" text={plainAnswer(guide.text)} />
        </div>
        <AskedDelete
          label={t`Delete guide`}
          question={t`Delete this study guide? Your quiz results stay.`}
          testId="ask-guide-delete"
          onDelete={onDelete}
        />
      </div>
    </details>
  )
}

function ChapterResultList({
  chapters,
  busy,
  onFollowUp,
}: {
  chapters: readonly QuizChapterView[]
  busy: boolean
  onFollowUp?: (resultId: string) => void
}) {
  const { t } = useLingui()
  return (
    <ul className="space-y-1.5">
      {chapters.map((chapter) => {
        const name = t(chapterName(chapter))
        return (
          <li
            key={chapter.chapterIndex}
            className="rounded-xl border border-r-line px-3.5 py-2.5"
            data-testid="ask-quiz-result"
            data-key={chapter.chapterIndex}
          >
            <p className="text-[14px] leading-snug [overflow-wrap:anywhere]">{name}</p>
            <p className="mt-0.5 text-[12.5px] text-r-muted">
              {t(scoreText(chapter))}
              {isWeak(chapter) && (
                <span className="ml-2 font-medium text-r-accent" data-testid="ask-quiz-weak">
                  {t`Worth another look`}
                </span>
              )}
            </p>
            {chapter.canFollowUp && onFollowUp && (
              <button
                type="button"
                onClick={() => onFollowUp(chapter.latest.id)}
                disabled={busy}
                aria-label={t`Quiz me on what I missed in ${name}`}
                data-testid="ask-quiz-follow-up"
                className={`mt-1.5 -ml-3 ${actionButton}`}
              >
                {t`Quiz me on what I missed`}
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/**
 * "Your quizzes in this book": the latest score on each chapter the reader was quizzed on, marking the ones worth
 * another look, so the list answers "where should I focus?", and the study guide written from what they missed. Shown
 * once there is a result or a guide, with a way to delete them.
 */
export function QuizResults({
  book,
  position,
  enabled,
  reloadKey,
  busy = false,
  onFollowUp,
  onWriteGuide,
  onDeleted,
  onNavigate,
}: {
  book: string
  position: PagePosition
  /** Signed in with the panel open: the results are loaded only then. */
  enabled: boolean
  /** Changes when a quiz is saved or a study guide written, to load the list again. */
  reloadKey: number
  /** An answer is on its way, so no new quiz or guide can start. */
  busy?: boolean
  /** Asks a new quiz on what the reader missed in a result. */
  onFollowUp?: (resultId: string) => void
  /** Writes a study guide from what the reader missed, in place of the one kept. */
  onWriteGuide?: () => void
  /** Called once the results or the guide are deleted and gone, to move focus somewhere useful. */
  onDeleted?: () => void
  /** Called as a link in the guide opens its page. */
  onNavigate?: () => void
}) {
  const { t } = useLingui()
  const { state, remove, removeGuide } = useQuizResults(book, position, { enabled, reloadKey })
  const [said, setSaid] = useState({ text: '', failed: false })
  const headingId = useId()

  const chapters = state?.state === 'ready' ? state.chapters : []
  const guide = state?.state === 'ready' ? state.guide : null
  /** Deletes with `remover`, and says so; emptied first, so the same failure twice is said twice. */
  const deleteSaying = async (remover: () => Promise<boolean>, done: string, failed: string) => {
    setSaid({ text: '', failed: false })
    const deleted = await remover()
    if (deleted) onDeleted?.()
    setSaid({ text: deleted ? done : failed, failed: !deleted })
    return deleted
  }
  const deleteAll = () =>
    deleteSaying(remove, t`Quiz results deleted.`, t`Couldn’t delete your quiz results. Try again.`)
  const deleteGuide = () =>
    deleteSaying(removeGuide, t`Study guide deleted.`, t`Couldn’t delete your study guide. Try again.`)
  const write = onWriteGuide && chapters.some((chapter) => chapter.canFollowUp) && (
    <button
      type="button"
      onClick={onWriteGuide}
      disabled={busy}
      data-testid="ask-guide-write"
      className={`-ml-3 ${actionButton}`}
    >
      {guide ? t`Write it again` : t`Write a study guide`}
    </button>
  )

  return (
    <>
      {(chapters.length > 0 || guide) && (
        <section className="mt-5 space-y-2" aria-labelledby={headingId} data-testid="ask-quiz-results">
          <h3 id={headingId} className="text-[13.5px] font-medium text-r-muted">
            {t`Your quizzes in this book`}
          </h3>
          {chapters.length > 0 && <ChapterResultList chapters={chapters} busy={busy} onFollowUp={onFollowUp} />}
          {guide ? (
            <StudyGuide guide={guide} write={write} onDelete={deleteGuide} onNavigate={onNavigate} />
          ) : (
            write && <div>{write}</div>
          )}
          <AskedDelete
            label={t`Delete quiz results`}
            question={t`Delete your quiz results and study guide for this book? Your conversation stays.`}
            testId="ask-quiz-results-delete"
            onDelete={deleteAll}
          />
        </section>
      )}
      {/** What was deleted is seen to be gone; that it couldn't be has to be shown. */}
      <p
        className={said.failed ? 'mt-2 text-[12.5px] text-r-ink' : 'sr-only'}
        aria-live="polite"
        data-testid="ask-quiz-results-status"
      >
        {said.text}
      </p>
    </>
  )
}
