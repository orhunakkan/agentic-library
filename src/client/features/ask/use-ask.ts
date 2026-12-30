import { type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { browserStorage } from '~/client/lib/storage-keys'
import { useOnline } from '~/client/lib/use-online'
import { getAskSetup } from '~/server/account-functions'
import type { AskErrorCode, AskEvent } from '~/shared/ask/events'
import {
  questionWithQuote,
  type Thread,
  type ThreadCitation,
  type ThreadStudy,
  type ThreadTurn,
} from '~/shared/ask/thread'
import type { PagePosition } from '~/shared/content/position'
import { saveQuizResult } from '../quizzes/quiz-results-client'
import { markSaved, unsavedResults } from '../quizzes/quiz-saves'
import { useQuizMarks } from '../quizzes/use-quiz-marks'
import { citationMarker, cleanModelText } from './answer-format'
import {
  type AskAction,
  type AskProblem,
  type AskRequest,
  type AskResult,
  historyFor,
  isStudyAction,
  sendQuestion,
} from './ask-client'
import { newQuiz, pick as pickIn, studyText } from './study'
import { holdThread } from './thread-claims'
import { type KeeperView, ThreadKeeper } from './thread-keeper'
import { emptyThread } from './thread-store'
import { threadsApi } from './threads-client'

export interface PendingAnswer {
  question: string
  quote: string | null
  action: AskAction | null
  text: string
  citations: ThreadCitation[]
}

export interface AskFailure {
  problem: AskProblem
  retryAt?: string
  question: string
  quote: string | null
  highlights: boolean
  action: AskAction | null
  prompt: string | null
  /** Sent with only the pages up to the reader's place, whatever the whole-book switch says, so a retry is too. */
  upToPage?: true
  /** A follow-up quiz's first result, so a retry follows it up too. */
  followUp?: string
}

/** Every error a stream can end with, each a problem the panel words; keyed by code so a new one can't be missed. */
export const STREAM_ERRORS: Record<AskErrorCode, AskProblem> = {
  key_rejected: 'key_rejected',
  billing: 'billing',
  busy: 'busy',
  too_long: 'too_long',
  bad_format: 'bad_format',
  unreachable: 'unreachable',
  failed: 'failed',
}

export type AskSetup = Awaited<ReturnType<typeof getAskSetup>>

const SIGNED_OUT: AskSetup = { signedIn: false }

/**
 * The reader's Ask setup, asked for each time the panel opens while signed in; `refresh` asks again. One request serves
 * the panel and where the conversation is kept.
 */
function useAskSetup({ active, signedIn }: { active: boolean; signedIn: boolean }) {
  const [setup, setSetup] = useState<AskSetup | null>(null)
  const [version, setVersion] = useState(0)
  const before = useRef<AskSetup | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` is how refresh() asks again
  useEffect(() => {
    if (!active || !signedIn) return
    let live = true
    getAskSetup()
      .then((loaded) => {
        if (!live) return
        before.current = null
        setSetup(loaded)
      })
      .catch(() => live && setSetup(before.current ?? SIGNED_OUT))
    return () => {
      live = false
    }
  }, [active, signedIn, version])
  const refresh = useCallback(() => setVersion((v) => v + 1), [])
  /** Asks again with nothing known meanwhile, and goes back to what was known if that can't be asked. */
  const reread = useCallback(() => {
    setSetup((known) => {
      before.current = known ?? before.current
      return null
    })
    refresh()
  }, [refresh])
  return { setup: signedIn ? setup : SIGNED_OUT, setSetup, refresh, reread }
}

const BROWSER_VIEW: KeeperView = { thread: emptyThread(), id: null, keptIn: 'browser', unsaved: false }

interface AskCallOptions {
  highlights?: boolean
  action?: AskAction | null
  prompt?: string | null
  spoken?: boolean
  /** With `spoken`: part of a conversation, whose answers are kept short to listen to. */
  conversation?: boolean
  /** Sends the book only up to the reader's place even when the thread's whole-book switch is on. */
  upToPage?: boolean
  /** With a quiz: the result of the quiz it follows up, on what the reader missed there. */
  followUp?: string
}

interface NormalizedAskCall {
  question: string
  quote: string | null
  highlights: boolean
  action: AskAction | null
  prompt: string | null
  upToPage: boolean
  followUp: string | null
  spoken: boolean
  conversation: boolean
}

function normalizeAskCall(question: string, quote: string | null, options: AskCallOptions): NormalizedAskCall {
  const action = options.action ?? null
  return {
    question: question.trim(),
    quote,
    highlights: options.highlights === true,
    action,
    prompt: options.prompt ?? null,
    upToPage: options.upToPage === true,
    followUp: action === 'quiz' ? (options.followUp ?? null) : null,
    spoken: options.spoken === true,
    conversation: options.conversation === true,
  }
}

function buildAskRequest(thread: Thread, position: PagePosition | null, call: NormalizedAskCall): AskRequest {
  const { question, quote, highlights, action, prompt, upToPage, followUp, spoken, conversation } = call
  return {
    position,
    wholeBook: thread.wholeBook && !upToPage,
    question,
    quote,
    history: historyFor(thread.turns),
    ...(highlights ? { highlights: true as const } : {}),
    ...(action ? { action } : {}),
    ...(prompt ? { prompt } : {}),
    ...(spoken ? { spoken: true as const } : {}),
    ...(spoken && conversation ? { conversation: true as const } : {}),
    ...(thread.tutor && !action ? { tutor: true as const } : {}),
    ...(followUp ? { followUp } : {}),
    ...(action === 'quiz' ? { mixed: true as const } : {}),
  }
}

function buildAssistantTurn({
  answer,
  study,
  studying,
  stopped,
}: {
  answer: PendingAnswer
  study: ThreadStudy | null
  studying: boolean
  stopped: boolean
}): ThreadTurn | null {
  if (study) return { role: 'assistant', text: studyText(study), citations: [], at: Date.now(), study }
  if (studying && stopped) return { role: 'assistant', text: '', citations: [], at: Date.now(), stopped: true }
  if (!answer.text.trim()) return null
  return {
    role: 'assistant',
    text: answer.text,
    citations: answer.citations,
    at: Date.now(),
    ...(stopped ? { stopped: true as const } : {}),
  }
}

function buildAskFailure(call: NormalizedAskCall, problem: AskProblem, retryAt?: string): AskFailure {
  const { question, quote, highlights, action, prompt, upToPage, followUp } = call
  return {
    problem,
    question,
    quote,
    highlights,
    action,
    prompt,
    ...(retryAt ? { retryAt } : {}),
    ...(upToPage ? { upToPage: true as const } : {}),
    ...(followUp ? { followUp } : {}),
  }
}

type StreamOutcome = { kind: 'continue' } | { kind: 'keep' } | { kind: 'fail'; problem: AskProblem }

function handleStreamEvent(
  event: AskEvent,
  state: { answer: PendingAnswer; study: ThreadStudy | null },
  context: { studying: boolean; upTo: PagePosition | null; followUp: string | null },
): StreamOutcome {
  switch (event.type) {
    case 'text':
      state.answer.text += cleanModelText(event.text)
      return { kind: 'continue' }
    case 'quiz':
      state.study = newQuiz(event.span, event.questions, {
        upTo: context.upTo ?? undefined,
        resultId: crypto.randomUUID(),
        followUpOf: context.followUp,
      })
      return { kind: 'continue' }
    case 'cards':
      state.study = { kind: 'cards', span: event.span, cards: event.cards }
      return { kind: 'continue' }
    case 'citation':
      state.answer.text += citationMarker(state.answer.citations.length)
      state.answer.citations.push({ pageHref: event.pageHref, label: event.label, citedText: event.citedText })
      return { kind: 'continue' }
    case 'error':
      return {
        kind: 'fail',
        problem: Object.hasOwn(STREAM_ERRORS, event.code) ? STREAM_ERRORS[event.code] : 'failed',
      }
    case 'done':
      if (event.stop === 'refusal') return { kind: 'fail', problem: 'refusal' }
      if (context.studying && !state.study) return { kind: 'fail', problem: 'failed' }
      return { kind: 'keep' }
  }
}

type AskStreamResult = { kind: 'keep'; stopped: boolean } | { kind: 'fail'; problem: AskProblem; retryAt?: string }

async function streamAskAnswer({
  bookSlug,
  request,
  send,
  signal,
  state,
  context,
  onProgress,
}: {
  bookSlug: string
  request: AskRequest
  send: AskOptions['send']
  signal: AbortSignal
  state: { answer: PendingAnswer; study: ThreadStudy | null }
  context: { studying: boolean; upTo: PagePosition | null; followUp: string | null }
  onProgress: (pending: PendingAnswer) => void
}): Promise<AskStreamResult> {
  try {
    const result = await (send ? send(request, signal) : sendQuestion(bookSlug, request, signal))
    if (!result.ok) return { kind: 'fail', problem: result.problem, retryAt: result.retryAt }
    for await (const event of result.events) {
      const outcome = handleStreamEvent(event, state, context)
      if (outcome.kind === 'continue') {
        onProgress({ ...state.answer, citations: [...state.answer.citations] })
        continue
      }
      return outcome.kind === 'keep' ? { kind: 'keep', stopped: false } : { kind: 'fail', problem: outcome.problem }
    }
    return { kind: 'fail', problem: 'failed' }
  } catch {
    return signal.aborted ? { kind: 'keep', stopped: true } : { kind: 'fail', problem: 'failed' }
  }
}

/**
 * Sends each finished quiz the account doesn't hold yet, and marks it saved once it does. It runs whenever the
 * conversation changes while signed in, so a failed save is tried again on the next answer or the next load, and on
 * reconnecting. It also runs after each save, for a quiz changed while its save was on the way. While the player has
 * the conversation nothing could be marked saved here, so nothing is sent.
 */
function useQuizResultSync({
  signedIn,
  lent,
  thread,
  bookSlug,
  current,
  store,
}: {
  signedIn: boolean
  lent: RefObject<boolean>
  thread: Thread
  bookSlug: string
  current: () => Thread
  store: (next: Thread) => void
}) {
  /** The ids of the quiz results on their way to the account, so each is sent once at a time. */
  const savingResults = useRef(new Set<string>())
  /** The ids the account refused for good (its book or page is gone, or the id is taken): not sent again. */
  const refusedResults = useRef(new Set<string>())
  const [savedResults, setSavedResults] = useState(0)
  const online = useOnline()
  const bumpSavedResults = useCallback(() => setSavedResults((n) => n + 1), [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: `thread`, `savedResults` and `online` are what send the rest
  useEffect(() => {
    if (!signedIn || lent.current) return
    /** The conversation as it is now, as a save may have been marked since the render this runs for. */
    for (const result of unsavedResults(current())) {
      if (savingResults.current.has(result.id) || refusedResults.current.has(result.id)) continue
      savingResults.current.add(result.id)
      void saveQuizResult(bookSlug, result).then((saved) => {
        savingResults.current.delete(result.id)
        if (!saved.ok) {
          if (saved.problem === 'invalid' || saved.problem === 'not_found') refusedResults.current.add(result.id)
          return
        }
        const open = current()
        const marked = markSaved(open, result)
        if (marked !== open) store(marked)
        setSavedResults((n) => n + 1)
      })
    }
  }, [signedIn, thread, bookSlug, store, current, savedResults, online])

  return { savedResults, bumpSavedResults }
}

/**
 * Owns a book's `ThreadKeeper`, its view state, handovers with the player via `holdThread`, account/browser storage
 * transitions, and flushing unsaved changes when the panel opens.
 */
function useThreadKeeper({
  bookSlug,
  openId,
  active,
  keeping,
  rereadSetup,
  abort,
  generation,
  answering,
  onReset,
}: {
  bookSlug: string
  openId: string | null
  active: boolean
  keeping: boolean | null
  rereadSetup: () => void
  abort: RefObject<AbortController | null>
  generation: RefObject<number>
  answering: RefObject<Promise<void>>
  onReset: () => void
}) {
  const [keeper, setKeeper] = useState<ThreadKeeper | null>(null)
  const [view, setView] = useState<KeeperView>(BROWSER_VIEW)
  const keeperRef = useRef(keeper)
  keeperRef.current = keeper
  const onResetRef = useRef(onReset)
  onResetRef.current = onReset
  /** Whether the player has the conversation, so this hook asks and keeps nothing until it is given back. */
  const lent = useRef(false)
  const [handedOver, setHandedOver] = useState(false)
  const [reopened, setReopened] = useState(0)
  /** The conversation to open in the account rather than the newest: the one open where it was handed over from. */
  const preferred = useRef(openId)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `reopened` is how a conversation given back opens again
  useEffect(() => {
    generation.current++
    abort.current?.abort()
    lent.current = false
    setHandedOver(false)
    const opened = new ThreadKeeper(bookSlug, { storage: browserStorage(), api: threadsApi }, setView)
    keeperRef.current = opened
    setKeeper(opened)
    setView(opened.view)
    onResetRef.current()
    const leave = holdThread(bookSlug, {
      letGo: async () => {
        lent.current = true
        setHandedOver(true)
        abort.current?.abort()
        await answering.current
        await opened.handOver()
        return opened.view.id
      },
      giveUp: () => opened.giveUp(),
      takeBack: (id) => {
        preferred.current = id
        /** Whether conversations are kept may have changed meanwhile, so nothing moves until that is known again. */
        rereadSetup()
        setReopened((n) => n + 1)
      },
    })
    return () => {
      /** An answer stopped as the hook goes is kept just after it, so what is unsaved is sent again then. */
      leave(Promise.all([opened.close(), answering.current.then(() => opened.flush())]), opened.view.id)
    }
  }, [bookSlug, reopened, rereadSetup])

  useEffect(() => {
    if (!keeper || keeping === null) return
    if (keeping && keeper.view.keptIn === 'browser') void keeper.keepInAccount(preferred.current)
    else if (!keeping && keeper.view.keptIn === 'account') keeper.keepInBrowser()
  }, [keeper, keeping])

  useEffect(() => {
    if (active) void keeper?.flush()
  }, [active, keeper])

  /** The open conversation as the keeper has it now, which a render may not show yet. */
  const current = useCallback(() => keeperRef.current?.view.thread ?? emptyThread(), [])
  const store = useCallback((next: Thread) => keeperRef.current?.store(next), [])
  const clear = useCallback(() => keeperRef.current?.clear(), [])
  const startNew = useCallback(async () => {
    await keeperRef.current?.startNew()
  }, [])
  const open = useCallback(async (id: string) => (await keeperRef.current?.open(id)) ?? false, [])
  const remove = useCallback(async (id: string) => (await keeperRef.current?.remove(id)) ?? false, [])
  const list = useCallback(() => keeperRef.current?.list() ?? Promise.resolve(null), [])
  const setKeep = useCallback(
    async (keep: boolean, deleteKept = false) => (await keeperRef.current?.setKeep(keep, deleteKept)) ?? false,
    [],
  )

  return { view, lent, handedOver, current, store, clear, startNew, open, remove, list, setKeep }
}

export interface AskOptions {
  signedIn?: boolean
  /** Whether the Ask panel is open: the setup is asked for then, and an unsaved conversation sent again. */
  active?: boolean
  /** Sends a question; to the book's own Ask when not given. Read afresh for each question. */
  send?: (request: AskRequest, signal: AbortSignal) => Promise<AskResult>
  /** The kept conversation to open first, when the account has it; the newest when not given. */
  openId?: string | null
}

export function useAsk(
  bookSlug: string,
  position: PagePosition | null,
  { signedIn = false, active = false, send, openId = null }: AskOptions = {},
) {
  const { setup, setSetup, refresh: refreshSetup, reread: rereadSetup } = useAskSetup({ active, signedIn })
  const [pending, setPending] = useState<PendingAnswer | null>(null)
  const [failure, setFailure] = useState<AskFailure | null>(null)
  const abort = useRef<AbortController | null>(null)
  const generation = useRef(0)
  const positionRef = useRef(position)
  positionRef.current = position
  const sendRef = useRef(send)
  sendRef.current = send
  /** Settles once the question being answered, if any, is over and its answer kept. */
  const answering = useRef<Promise<void>>(Promise.resolve())
  /** Keeps the conversation where the reader's setting says, once the setup has said. */
  const keeping = setup?.signedIn ? setup.keepAskHistory : null

  const {
    view,
    lent,
    handedOver,
    current,
    store,
    clear: clearKeeper,
    startNew: startNewKeeper,
    open: openKeeper,
    remove: removeThread,
    list: listThreads,
    setKeep: setKeepHistory,
  } = useThreadKeeper({
    bookSlug,
    openId,
    active,
    keeping,
    rereadSetup,
    abort,
    generation,
    answering,
    onReset: () => {
      setPending(null)
      setFailure(null)
    },
  })
  const thread = view.thread

  useEffect(() => () => abort.current?.abort(), [])

  const { savedResults, bumpSavedResults } = useQuizResultSync({
    signedIn,
    lent,
    thread,
    bookSlug,
    current,
    store,
  })

  const ask = useCallback(
    async (question: string, quote: string | null = null, options: AskCallOptions = {}) => {
      const call = normalizeAskCall(question, quote, options)
      if (!call.question || abort.current || lent.current) return
      const controller = new AbortController()
      abort.current = controller
      const { promise, resolve: answered } = Promise.withResolvers<void>()
      answering.current = promise
      const mine = generation.current
      setFailure(null)
      const answer: PendingAnswer = {
        question: call.question,
        quote: call.quote,
        action: call.action,
        text: '',
        citations: [],
      }
      const state: { answer: PendingAnswer; study: ThreadStudy | null } = { answer, study: null }
      const studying = isStudyAction(call.action)
      const upTo = positionRef.current
      setPending({ ...answer })
      const asked: ThreadTurn = {
        role: 'user',
        text: questionWithQuote(call.question, call.quote),
        citations: [],
        at: Date.now(),
      }
      try {
        const request = buildAskRequest(current(), upTo, call)
        const outcome = await streamAskAnswer({
          bookSlug,
          request,
          send: sendRef.current,
          signal: controller.signal,
          state,
          context: { studying, upTo, followUp: call.followUp },
          onProgress: setPending,
        })
        if (generation.current !== mine) return
        if (outcome.kind === 'keep') {
          const reply = buildAssistantTurn({ answer, study: state.study, studying, stopped: outcome.stopped })
          const turns = reply ? [...current().turns, asked, reply] : [...current().turns, asked]
          store({ ...current(), turns })
        } else {
          setFailure(buildAskFailure(call, outcome.problem, outcome.retryAt))
        }
      } finally {
        abort.current = null
        answered()
        setPending(null)
        /** The account may have kept the guide, even when its last lines never arrived. */
        if (call.action === 'guide') bumpSavedResults()
      }
    },
    [bookSlug, store, current, bumpSavedResults, lent],
  )

  const quizMarks = useQuizMarks(bookSlug, thread, current, store)

  const stop = useCallback(() => abort.current?.abort(), [])

  const retry = useCallback(() => {
    if (failure)
      void ask(failure.question, failure.quote, {
        highlights: failure.highlights,
        action: failure.action,
        prompt: failure.prompt,
        upToPage: failure.upToPage,
        followUp: failure.followUp,
      })
  }, [ask, failure])

  const pick = useCallback(
    (turnIndex: number, question: number, choice: number) => {
      const open = current()
      const turn = open.turns[turnIndex]
      if (!turn?.study) return
      const study = pickIn(turn.study, question, choice)
      if (study === turn.study) return
      store({ ...open, turns: open.turns.map((t, i) => (i === turnIndex ? { ...t, study } : t)) })
    },
    [store, current],
  )

  /** Stops any answer on its way, so it isn't added to the conversation that takes its place. */
  const leave = useCallback(() => {
    generation.current++
    abort.current?.abort()
    setFailure(null)
  }, [])

  /** Kept in this browser: empties the conversation. The switches outlive it, also across a reload. */
  const clear = useCallback(() => {
    leave()
    clearKeeper()
  }, [leave, clearKeeper])

  /** Kept in the account: keeps the open conversation and starts an empty one. */
  const startNew = useCallback(async () => {
    leave()
    await startNewKeeper()
  }, [leave, startNewKeeper])

  const openThread = useCallback(
    async (id: string) => {
      leave()
      return openKeeper(id)
    },
    [leave, openKeeper],
  )

  /** Turns keeping conversations in the account on or off; answers whether it changed. */
  const setKeep = useCallback(
    async (keep: boolean, deleteKept = false) => {
      const changed = await setKeepHistory(keep, deleteKept)
      if (changed) setSetup((known) => (known?.signedIn ? { ...known, keepAskHistory: keep } : known))
      return changed
    },
    [setSetup, setKeepHistory],
  )

  const setWholeBook = useCallback((wholeBook: boolean) => store({ ...current(), wholeBook }), [store, current])

  const setTutor = useCallback(
    (on: boolean) => {
      const { tutor: _, ...rest } = current()
      store(on ? { ...rest, tutor: true } : rest)
    },
    [store, current],
  )

  return {
    thread,
    pending,
    failure,
    ask,
    stop,
    retry,
    clear,
    setWholeBook,
    setTutor,
    pick,
    /** Answers and marks a quiz's written questions. */
    quizMarks,
    busy: pending !== null,
    setup,
    refreshSetup,
    /** Where the open conversation is kept, and its id in the account. */
    keptIn: view.keptIn,
    threadId: view.id,
    /** Whether the player has the conversation for now, so nothing can be asked here. */
    lent: handedOver,
    startNew,
    openThread,
    removeThread,
    listThreads,
    setKeep,
    /** Counts the quiz results saved and the study guides that ended here, so a list of them can load again. */
    savedResults,
    /** Whether the panel is open: anything it loads for itself waits until then. */
    active,
  }
}
