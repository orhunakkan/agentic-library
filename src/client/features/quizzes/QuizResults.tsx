import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useOnline } from '~/client/lib/use-online'
import type { PagePosition } from '~/shared/content/position'
import type { QuizChapterView, QuizResultsState } from '~/shared/quizzes/contract'
import { deleteQuizResults, listQuizResults } from './quiz-results-client'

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

  /** Deletes the book's results; answers whether it did. */
  const remove = useCallback(async () => {
    const deleted = await deleteQuizResults(book)
    if (deleted.ok) setLoaded({ book, state: { state: 'ready', chapters: [], guide: null } })
    return deleted.ok
  }, [book])

  return { state: enabled && loaded?.book === book ? loaded.state : null, remove }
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

/**
 * "Your quizzes in this book": the latest score on each chapter the reader was quizzed on, marking the ones worth
 * another look, so the list answers "where should I focus?". Shown once there is a result, with a way to delete them.
 */
export function QuizResults({
  book,
  position,
  enabled,
  reloadKey,
  busy = false,
  onFollowUp,
  onDeleted,
}: {
  book: string
  position: PagePosition
  /** Signed in with the panel open: the results are loaded only then. */
  enabled: boolean
  /** Changes when a quiz is saved, to load the list again. */
  reloadKey: number
  /** An answer is on its way, so no new quiz can start. */
  busy?: boolean
  /** Asks a new quiz on what the reader missed in a result. */
  onFollowUp?: (resultId: string) => void
  /** Called once the results are deleted and the list is gone, to move focus somewhere useful. */
  onDeleted?: () => void
}) {
  const { t } = useLingui()
  const { state, remove } = useQuizResults(book, position, { enabled, reloadKey })
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [said, setSaid] = useState('')
  const headingId = useId()
  const deleteButton = useRef<HTMLButtonElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const asked = useRef(false)

  useEffect(() => {
    if (confirming) cancelButton.current?.focus()
    else if (asked.current) deleteButton.current?.focus()
  }, [confirming])

  const chapters = state?.state === 'ready' ? state.chapters : []
  const confirm = async () => {
    setDeleting(true)
    const deleted = await remove()
    setDeleting(false)
    /** Kept, focus goes back to Delete; gone, the list goes with it, so focus moves on to the question box. */
    asked.current = !deleted
    setConfirming(false)
    if (deleted) onDeleted?.()
    setSaid(deleted ? t`Quiz results deleted.` : t`Couldn’t delete your quiz results. Try again.`)
  }

  return (
    <>
      {chapters.length > 0 && (
        <section className="mt-5 space-y-2" aria-labelledby={headingId} data-testid="ask-quiz-results">
          <h3 id={headingId} className="text-[13.5px] font-medium text-r-muted">
            {t`Your quizzes in this book`}
          </h3>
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
                      className="mt-1.5 -ml-3 inline-flex min-h-9 items-center rounded-full px-3 text-[13px] font-medium text-r-accent transition hover:bg-r-line/60 eink:hover:bg-transparent disabled:opacity-50"
                    >
                      {t`Quiz me on what I missed`}
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
          {confirming ? (
            <fieldset className="space-y-2 rounded-xl border border-r-line px-3.5 py-2.5 text-[13.5px]">
              <legend className="float-left mb-2 w-full">
                {t`Delete your quiz results for this book? Your conversation stays.`}
              </legend>
              <div className="clear-both flex gap-2">
                <button
                  type="button"
                  onClick={() => void confirm()}
                  disabled={deleting}
                  data-testid="ask-quiz-results-delete-confirm"
                  className="inline-flex min-h-9 items-center rounded-full bg-r-accent px-3.5 text-[13px] font-semibold text-r-paper transition hover:brightness-105 disabled:opacity-50"
                >
                  {t`Delete`}
                </button>
                <button
                  type="button"
                  ref={cancelButton}
                  onClick={() => setConfirming(false)}
                  data-testid="ask-quiz-results-delete-cancel"
                  className={textButton}
                >
                  {t`Cancel`}
                </button>
              </div>
            </fieldset>
          ) : (
            <button
              type="button"
              ref={deleteButton}
              onClick={() => {
                asked.current = true
                setSaid('')
                setConfirming(true)
              }}
              data-testid="ask-quiz-results-delete"
              className={`-ml-3 ${textButton}`}
            >
              {t`Delete quiz results`}
            </button>
          )}
        </section>
      )}
      <p className="sr-only" aria-live="polite" data-testid="ask-quiz-results-status">
        {said}
      </p>
    </>
  )
}
