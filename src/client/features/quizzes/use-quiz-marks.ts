import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Thread, ThreadWritten } from '~/shared/ask/thread'
import type { ShortMark } from '~/shared/quizzes/contract'
import { type MarkProblem, markAnswer } from './quiz-results-client'
import { answerWith, changeWritten, markAs, takeMark, unknownAnswer, writtenAt } from './quiz-saves'

/** A short answer's mark under way, or why it didn't come: `offline` is a request that never left this device. */
export type Marking = 'marking' | { problem: MarkProblem | 'offline'; retryAt?: string }

const keyOf = (resultId: string, index: number) => `${resultId}:${index}`

interface MarkerDeps {
  /** The open conversation as it is now. */
  current: () => Thread
  store: (thread: Thread) => void
  /** Told as a mark is asked for, and when it came (null) or didn't. */
  onMarking: (key: string, marking: Marking | null) => void
}

/**
 * Answers and marks the written questions of the quizzes in the open conversation, each found by its quiz's result and
 * its place. A blank is marked here and a short answer by the reader's model, whose mark is dropped when the reader has
 * opened another conversation, or marked the answer themselves, meanwhile.
 */
export function quizMarker(book: string, { current, store, onMarking }: MarkerDeps) {
  const onTheWay = new Map<string, AbortController>()
  /** Marks that came while nothing could be stored, as the player had the conversation. */
  const held = new Map<string, { resultId: string; index: number; given: string; mark: ShortMark }>()

  const change = (resultId: string, index: number, apply: (question: ThreadWritten) => ThreadWritten | null) => {
    const open = current()
    const changed = changeWritten(open, resultId, index, apply)
    if (changed !== open) store(changed)
  }

  /** Takes the model's mark, and holds it when the conversation still has the question but didn't take the mark. */
  const take = (resultId: string, index: number, given: string, mark: ShortMark) => {
    change(resultId, index, (question) => takeMark(question, given, mark))
    const question = writtenAt(current(), resultId, index)
    const key = keyOf(resultId, index)
    if (question?.given === given && question.right === null) held.set(key, { resultId, index, given, mark })
    else held.delete(key)
  }

  /** Has the model mark a short answer that has none yet, once at a time. */
  const mark = async (resultId: string, index: number) => {
    const key = keyOf(resultId, index)
    const asked = writtenAt(current(), resultId, index)
    if (asked?.kind !== 'short' || !asked.given || asked.right !== null || onTheWay.has(key)) return
    const { question, expected, points, given, source } = asked
    const request = new AbortController()
    onTheWay.set(key, request)
    onMarking(key, 'marking')
    const answer = { question, expected, points, position: source.position, given }
    const result = await markAnswer(book, answer, request.signal)
    if (request.signal.aborted) return
    onTheWay.delete(key)
    if (result.ok) {
      take(resultId, index, given, result.value)
      onMarking(key, null)
      return
    }
    const { problem, retryAt } = result
    const reason = problem === 'failed' && !navigator.onLine ? 'offline' : problem
    onMarking(key, { problem: reason, ...(retryAt ? { retryAt } : {}) })
  }

  return {
    check: (resultId: string, index: number, text: string) => {
      change(resultId, index, (question) => answerWith(question, text))
      void mark(resultId, index)
    },
    dontKnow: (resultId: string, index: number) => change(resultId, index, unknownAnswer),
    retry: (resultId: string, index: number) => void mark(resultId, index),
    /** The reader's own mark, over the comparison's, the model's or none. */
    markAs: (resultId: string, index: number, right: boolean) => {
      change(resultId, index, (question) => markAs(question, right))
      onMarking(keyOf(resultId, index), null)
    },
    /** Tries the held marks again; called as the conversation changes. */
    settle: () => {
      for (const { resultId, index, given, mark } of [...held.values()]) take(resultId, index, given, mark)
    },
    /** Gives up the marks on their way, and the held ones. */
    close: () => {
      held.clear()
      for (const request of onTheWay.values()) request.abort()
      onTheWay.clear()
    },
  }
}

/** A book's `quizMarker`, with the marks under way and the ones that failed as state. */
export function useQuizMarks(book: string, thread: Thread, current: () => Thread, store: (thread: Thread) => void) {
  const [markings, setMarkings] = useState<ReadonlyMap<string, Marking>>(new Map())
  const onMarking = useCallback((key: string, marking: Marking | null) => {
    setMarkings((known) => {
      const next = new Map(known)
      if (marking) next.set(key, marking)
      else next.delete(key)
      return next
    })
  }, [])
  const marker = useMemo(() => quizMarker(book, { current, store, onMarking }), [book, current, store, onMarking])
  useEffect(
    () => () => {
      marker.close()
      setMarkings(new Map())
    },
    [marker],
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: a held mark is tried again when the conversation changes
  useEffect(() => marker.settle(), [marker, thread])
  return useMemo(() => {
    const { close: _close, settle: _settle, ...actions } = marker
    const markingOf = (resultId: string, index: number) => markings.get(keyOf(resultId, index)) ?? null
    return { ...actions, markingOf }
  }, [marker, markings])
}

export type QuizMarks = ReturnType<typeof useQuizMarks>
