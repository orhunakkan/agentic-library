import { Switch } from '@base-ui/react/switch'
import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import {
  ArrowUp,
  Check,
  Copy,
  History,
  Layers,
  ListChecks,
  NotebookPen,
  Square,
  SquarePen,
  Trash2,
  Volume2,
  X,
} from 'lucide-react'
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react'
import { useToast } from '~/client/components/Toast'
import { cn } from '~/client/lib/cn'
import { pageLabelText } from '~/client/lib/page-label'
import { questionWithQuote, type ThreadTurn } from '~/shared/ask/thread'
import type { AskPromptChoice } from '~/shared/ask-prompts/prompts'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { AI_PROVIDERS, type AiProvider, aiModelName, providerName } from '~/shared/lib/ai-models'
import { codePointCount } from '~/shared/lib/code-point-count'
import { ReportAnswer } from '../ai-reports/ReportAnswer'
import { MicButton, switchRoot, switchThumb } from '../ask-voice/MicButton'
import type { AskVoice } from '../ask-voice/use-ask-voice'
import { VoiceNotices } from '../ask-voice/VoiceNotices'
import { addJournalEntry } from '../book-journal/journal-client'
import { QuizResults } from '../quizzes/QuizResults'
import { AnswerText } from './AnswerText'
import { AskFailureNotice } from './AskFailureNotice'
import { AskHistory } from './AskHistory'
import { plainAnswer } from './answer-format'
import { type AskAction, QUESTION_MAX } from './ask-client'
import type { AskPlace } from './ask-place'
import { failureMessage, problemMessage } from './ask-problems'
import { CardsTurn } from './CardsTurn'
import { HistoryOffer } from './HistoryOffer'
import { PromptsMenu } from './PromptsMenu'
import { PROMPTS_HINT, promptsFor } from './prompts'
import { QuizTurn } from './QuizTurn'
import { journalEntryFor, savedProblemText } from './save-answer'
import {
  FOLLOW_UP_QUESTION,
  GUIDE_QUESTION,
  listeningSuggestions,
  QUIZ_QUESTION,
  quickQuestions,
  type Suggestion,
  suggestions,
} from './suggestions'
import type { AskFailure, AskSetup, useAsk } from './use-ask'

export type AskState = ReturnType<typeof useAsk>

const COUNT_FROM = 1_800

type Blocker = 'signed_out' | 'no_key'

function blockedBy(setup: AskSetup | null): Blocker | null {
  if (!setup) return null
  if (!setup.signedIn) return 'signed_out'
  return setup.hasKey ? null : 'no_key'
}

function waitingText(action: AskAction | null): MessageDescriptor {
  if (action === 'quiz') return msg`Writing your quiz…`
  if (action === 'flashcards') return msg`Writing your flashcards…`
  if (action === 'guide') return msg`Writing your study guide…`
  return msg`Reading the book…`
}

function StatusText({
  pending,
  failure,
  provider,
  talking,
}: {
  pending: AskState['pending']
  failure: AskFailure | null
  provider: AiProvider
  /** In a spoken conversation, whose bar says it is thinking without talking over the answer. */
  talking: boolean
}) {
  const { t } = useLingui()
  if (pending) return pending.text || talking ? '' : t(waitingText(pending.action))
  return failure ? t(failureMessage(failure.problem, undefined, failure.action, provider)) : ''
}

/** Who gets the question: the chosen model's provider, or Anthropic until the setup says. */
const providerFor = (setup: AskSetup | null): AiProvider => (setup?.signedIn ? setup.provider : 'anthropic')

const headerButton =
  'inline-flex h-11 items-center gap-1.5 rounded-full px-3 text-[13px] text-r-muted transition hover:bg-r-line/60 eink:hover:bg-transparent hover:text-r-ink'

function ModelLabel({ setup }: { setup: Extract<AskSetup, { signedIn: true }> }) {
  const { t } = useLingui()
  const { endpointModel } = setup
  if (setup.model !== 'compatible') return aiModelName(setup.model)
  if (endpointModel) return t`Your endpoint: ${endpointModel}`
  return t`Your endpoint`
}

function ModelLink({ setup }: { setup: AskSetup | null }) {
  if (!setup?.signedIn || !setup.hasKey) return null
  return (
    <Link
      to="/account/api-keys"
      hash="model"
      data-testid="ask-model"
      className="block truncate text-[12px] text-r-muted underline-offset-2 hover:text-r-ink hover:underline"
    >
      <ModelLabel setup={setup} />
    </Link>
  )
}

function PanelHeader({
  heading,
  setup,
  signedIn,
  showHistory,
  historyButton,
  canReset,
  keptIn,
  onToggleHistory,
  onStartNew,
  onClear,
  onClose,
}: {
  heading: ReactNode
  setup: AskSetup | null
  signedIn: boolean
  showHistory: boolean
  historyButton: RefObject<HTMLButtonElement | null>
  canReset: boolean
  keptIn: AskState['keptIn']
  onToggleHistory: () => void
  onStartNew: () => void
  onClear: () => void
  onClose: () => void
}) {
  const { t } = useLingui()
  return (
    <div className="flex items-center gap-1 border-b border-r-line py-2 pr-2 pl-5">
      <div className="min-w-0 flex-1">
        {heading}
        <ModelLink setup={setup} />
      </div>
      {signedIn && (
        <button
          type="button"
          ref={historyButton}
          onClick={onToggleHistory}
          aria-pressed={showHistory}
          data-testid="ask-history"
          className={headerButton}
        >
          <History className="size-4" aria-hidden />
          {t`History`}
        </button>
      )}
      {canReset && keptIn === 'account' && (
        <button type="button" onClick={onStartNew} data-testid="ask-new" className={headerButton}>
          <SquarePen className="size-4" aria-hidden />
          {t`New`}
        </button>
      )}
      {canReset && keptIn === 'browser' && (
        <button type="button" onClick={onClear} data-testid="ask-clear" className={headerButton}>
          <Trash2 className="size-4" aria-hidden />
          {t`Clear`}
        </button>
      )}
      <button
        type="button"
        onClick={onClose}
        aria-label={t`Close Ask this book`}
        data-testid="ask-close"
        className="grid size-11 shrink-0 place-items-center rounded-full transition hover:bg-r-line/60 eink:hover:bg-transparent"
      >
        <X className="size-5" aria-hidden />
      </button>
    </div>
  )
}

function PanelBody({
  showHistory,
  blocked,
  place,
  signedIn,
  ask,
  voice,
  onNavigate,
  onCite,
  onCloseHistory,
  onStartQuestion,
  question,
  setQuestion,
  box,
  currentHref,
  quote,
  onClearQuote,
  highlightPages,
  prompts,
  provider,
  citesPages,
}: {
  showHistory: boolean
  blocked: Blocker | null
  place: AskPlace
  signedIn: boolean
  ask: AskState
  voice?: AskVoice
  onNavigate?: () => void
  onCite?: (href: string) => boolean
  onCloseHistory: () => void
  onStartQuestion: (text: string) => void
  question: string
  setQuestion: (text: string) => void
  box: RefObject<HTMLTextAreaElement | null>
  currentHref: string
  quote: string | null
  onClearQuote?: () => void
  highlightPages: readonly number[]
  prompts: readonly AskPromptChoice[] | null
  provider: AiProvider
  citesPages: boolean
}) {
  if (showHistory) return <AskHistory ask={ask} onClose={onCloseHistory} />
  if (blocked) return <Blocked kind={blocked} currentHref={currentHref} provider={provider} />
  return (
    <>
      <ScopeLine place={place} ask={ask} />
      <Thread
        place={place}
        ask={ask}
        voice={voice}
        onNavigate={onNavigate}
        onCite={onCite}
        onStart={onStartQuestion}
        onFocusQuestion={() => box.current?.focus()}
        highlightPages={highlightPages}
        noPrompts={prompts?.length === 0}
        provider={provider}
        citesPages={citesPages}
        signedIn={signedIn}
        top={<HistoryOffer ask={ask} signedIn={signedIn} onSettled={() => box.current?.focus()} />}
      />
      <QuestionBox
        place={place}
        onStart={onStartQuestion}
        ask={ask}
        voice={voice}
        question={question}
        setQuestion={setQuestion}
        box={box}
        quote={quote}
        onClearQuote={onClearQuote}
        prompts={prompts ?? []}
        provider={provider}
      />
    </>
  )
}

export interface AskPanelProps {
  place: AskPlace
  signedIn: boolean
  ask: AskState
  voice?: AskVoice
  heading: ReactNode
  onClose: () => void
  onNavigate?: () => void
  /** Follows a citation itself, such as by playing its time, and says so; any other opens its page. */
  onCite?: (href: string) => boolean
  textareaRef?: RefObject<HTMLTextAreaElement | null>
  currentHref: string
  quote?: string | null
  onClearQuote?: () => void
  highlightPages?: readonly number[]
}

export function AskPanel({
  place,
  signedIn,
  ask,
  voice,
  heading,
  onClose,
  onNavigate,
  onCite,
  textareaRef,
  currentHref,
  quote = null,
  onClearQuote,
  highlightPages = [],
}: AskPanelProps) {
  const { setup, refreshSetup } = ask
  const problem = ask.failure?.problem
  useEffect(() => {
    if (problem === 'signed_out' || problem === 'no_key' || problem === 'no_prompt') refreshSetup()
  }, [problem, refreshSetup])

  const blocked = blockedBy(setup)
  const provider = providerFor(setup)
  const citesPages = AI_PROVIDERS[provider].citations
  const listening = place.kind === 'listening'
  const prompts: readonly AskPromptChoice[] | null = setup?.signedIn && !listening ? setup.prompts : null
  const [question, setQuestion] = useState('')
  const ownBox = useRef<HTMLTextAreaElement>(null)
  const box = textareaRef ?? ownBox
  const [showHistory, setShowHistory] = useState(false)
  const historyButton = useRef<HTMLButtonElement>(null)
  const { book } = place
  // biome-ignore lint/correctness/useExhaustiveDependencies: another book goes back to its conversation
  useEffect(() => setShowHistory(false), [book])
  const closeHistory = () => {
    setShowHistory(false)
    requestAnimationFrame(() => historyButton.current?.focus())
  }
  const toggleHistory = () => {
    if (showHistory) return closeHistory()
    /** History takes the place of the conversation's controls, so it can't go on unseen behind it. */
    if (voice?.turn.talking) voice.reset()
    setShowHistory(true)
  }
  /** New in the account, Clear in this browser: both once the conversation has turns. */
  const canReset = !blocked && !showHistory && ask.thread.turns.length > 0
  const startQuestion = (text: string) => {
    setQuestion(text)
    requestAnimationFrame(() => {
      box.current?.focus()
      box.current?.setSelectionRange(text.length, text.length)
    })
  }

  return (
    <div className="flex h-full min-h-0 flex-col font-sans text-r-ink">
      <PanelHeader
        heading={heading}
        setup={setup}
        signedIn={signedIn}
        showHistory={showHistory}
        historyButton={historyButton}
        canReset={canReset}
        keptIn={ask.keptIn}
        onToggleHistory={toggleHistory}
        onStartNew={() => {
          voice?.reset()
          void ask.startNew()
        }}
        onClear={() => {
          voice?.reset()
          ask.clear()
        }}
        onClose={onClose}
      />
      <PanelBody
        showHistory={showHistory}
        blocked={blocked}
        place={place}
        signedIn={signedIn}
        ask={ask}
        voice={voice}
        onNavigate={onNavigate}
        onCite={onCite}
        onCloseHistory={closeHistory}
        onStartQuestion={startQuestion}
        question={question}
        setQuestion={setQuestion}
        box={box}
        currentHref={currentHref}
        quote={quote}
        onClearQuote={onClearQuote}
        highlightPages={highlightPages}
        prompts={prompts}
        provider={provider}
        citesPages={citesPages}
      />
    </div>
  )
}

const blockedLink =
  'inline-flex h-11 items-center rounded-xl bg-r-accent px-5 text-[14.5px] font-semibold text-r-paper transition hover:brightness-105'

function Blocked({ kind, currentHref, provider }: { kind: Blocker; currentHref: string; provider: AiProvider }) {
  const { t } = useLingui()
  return (
    <div className="space-y-4 px-5 py-6 text-[14.5px] leading-relaxed">
      <p data-testid="ask-blocked">{t(problemMessage(kind, provider))}</p>
      {kind === 'signed_out' ? (
        <Link to="/login" search={{ next: currentHref }} className={blockedLink} data-testid="ask-sign-in">
          {t`Sign in`}
        </Link>
      ) : (
        <Link to="/account/api-keys" className={blockedLink} data-testid="ask-add-key">
          {t`Add an API key`}
        </Link>
      )}
    </div>
  )
}

/** What the answers draw on, and in tutor mode how Ask answers: a whole sentence for each. */
function scopeText({ page, whole, tutor }: { page: string; whole: boolean; tutor: boolean }): MessageDescriptor {
  if (whole)
    return tutor
      ? msg`Using the whole book (may include spoilers). Tutor mode: Ask answers with questions.`
      : msg`Using the whole book (may include spoilers)`
  return tutor
    ? msg`Using pages up to ${page}. Tutor mode: Ask answers with questions.`
    : msg`Using pages up to ${page}`
}

function ScopeLine({ place, ask }: { place: AskPlace; ask: AskState }) {
  const { t, i18n } = useLingui()
  const whole = ask.thread.wholeBook
  const tutor = ask.thread.tutor === true
  /** Its time would be announced over and over if the book plays while Ask is open, so it isn't a live region. */
  if (place.kind === 'listening')
    return (
      <p className="border-b border-r-line px-5 py-2.5 text-[13px] text-r-muted tabular" data-testid="ask-scope">
        {place.scope}
      </p>
    )
  return (
    <div className="space-y-2 border-b border-r-line px-5 py-2.5 text-[13px]">
      <p className="text-r-muted" aria-live="polite" data-testid="ask-scope">
        {t(scopeText({ page: pageLabelText(i18n, place.scope), whole, tutor }))}
      </p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <ScopeSwitch
          label={t`Use the whole book`}
          checked={whole}
          onChange={ask.setWholeBook}
          testId="ask-whole-book"
        />
        <ScopeSwitch label={t`Tutor mode`} checked={tutor} onChange={ask.setTutor} testId="ask-tutor" />
      </div>
    </div>
  )
}

function ScopeSwitch({
  label,
  checked,
  onChange,
  testId,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  testId: string
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: Switch.Root renders the switch button this label wraps
    <label className="flex cursor-pointer items-center gap-2 text-r-ink">
      <span className="max-[380px]:sr-only">{label}</span>
      <Switch.Root
        checked={checked}
        onCheckedChange={(next) => onChange(next)}
        aria-label={label}
        data-testid={testId}
        className={switchRoot}
      >
        <Switch.Thumb className={switchThumb} />
      </Switch.Root>
    </label>
  )
}

function PendingTurn({
  pending,
  onNavigate,
  onCite,
}: {
  pending: NonNullable<AskState['pending']>
  onNavigate?: () => void
  onCite?: (href: string) => boolean
}) {
  const { t } = useLingui()
  return (
    <>
      <Question text={questionWithQuote(pending.question, pending.quote)} />
      <li className="text-r-ink" data-testid="ask-pending">
        {pending.text ? (
          <AnswerText text={pending.text} citations={pending.citations} onNavigate={onNavigate} onCite={onCite} />
        ) : (
          <p className="animate-pulse text-[14px] text-r-muted">{t(waitingText(pending.action))}</p>
        )}
      </li>
    </>
  )
}

function Thread({
  place,
  ask,
  voice,
  onNavigate,
  onCite,
  onStart,
  onFocusQuestion,
  highlightPages,
  noPrompts,
  provider,
  citesPages,
  signedIn,
  top,
}: {
  place: AskPlace
  ask: AskState
  voice?: AskVoice
  onNavigate?: () => void
  onCite?: (href: string) => boolean
  onStart: (text: string) => void
  /** Moves focus to the question box. */
  onFocusQuestion: () => void
  highlightPages: readonly number[]
  noPrompts: boolean
  provider: AiProvider
  /** Whether answers can be saved to the book's journal, which needs an account. */
  signedIn: boolean
  /** Shown above the conversation: the offer to keep it in the account. */
  top?: ReactNode
  /** Whether the chosen model's answers link to the pages they use: Claude's do. */
  citesPages: boolean
}) {
  const { t } = useLingui()
  const scroller = useRef<HTMLDivElement>(null)
  const { thread, pending, failure } = ask
  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolls on each change of the thread or answer
  useEffect(() => {
    const container = scroller.current
    if (container) container.scrollTop = container.scrollHeight
  }, [thread.turns.length, pending?.text, failure])

  const empty = thread.turns.length === 0 && !pending && !failure
  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
      {top}
      {empty ? (
        <Suggestions
          place={place}
          ask={ask}
          onStart={onStart}
          onFocusQuestion={onFocusQuestion}
          onNavigate={onNavigate}
          highlightPages={highlightPages}
          noPrompts={noPrompts}
          citesPages={citesPages}
          signedIn={signedIn}
        />
      ) : (
        <ol className="space-y-4" aria-label={t`Questions and answers`}>
          {thread.turns.map((turn, i) => (
            <Turn
              key={`${turn.role}-${turn.at}`}
              turn={turn}
              index={i}
              ask={ask}
              voice={voice}
              bookSlug={place.book}
              quizzes={place.kind === 'reading'}
              provider={provider}
              onNavigate={onNavigate}
              onCite={onCite}
              canSave={signedIn}
            />
          ))}
          {pending && <PendingTurn pending={pending} onNavigate={onNavigate} onCite={onCite} />}
          {failure && <AskFailureNotice failure={failure} onRetry={ask.retry} provider={provider} />}
        </ol>
      )}
      <p className="sr-only" role="status" data-testid="ask-status">
        <StatusText pending={pending} failure={failure} provider={provider} talking={voice?.turn.talking === true} />
      </p>
    </div>
  )
}

function Question({ text }: { text: string }) {
  const { t } = useLingui()
  return (
    <li className="ml-8 flex justify-end" data-testid="ask-question">
      <p className="rounded-2xl rounded-br-md bg-r-accent/12 eink:bg-r-paper eink:ring-1 eink:ring-r-ink px-3.5 py-2 text-[14.5px] leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">
        <span className="sr-only">{t`You asked:`} </span>
        {text}
      </p>
    </li>
  )
}

function StoppedBadge() {
  const { t } = useLingui()
  return (
    <span
      className="rounded-full bg-r-line/60 px-2 py-0.5 eink:bg-r-paper eink:ring-1 eink:ring-r-ink"
      data-testid="ask-stopped"
    >
      {t({ message: 'Stopped', context: 'an answer the reader stopped' })}
    </span>
  )
}

function AnswerTurn({
  turn,
  index,
  ask,
  voice,
  bookSlug,
  onNavigate,
  onCite,
  canSave,
}: {
  turn: ThreadTurn
  index: number
  ask: AskState
  voice?: AskVoice
  bookSlug: string
  onNavigate?: () => void
  onCite?: (href: string) => boolean
  canSave: boolean
}) {
  const { t } = useLingui()
  const toast = useToast()
  if (turn.stopped && !turn.text.trim()) {
    return (
      <li className="text-[12.5px] text-r-muted" data-testid="ask-answer" data-key={turn.at}>
        <StoppedBadge />
      </li>
    )
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(plainAnswer(turn.text))
      toast(t`Answer copied`)
    } catch {
      toast(t`Couldn’t copy the answer`)
    }
  }
  return (
    <li data-testid="ask-answer" data-key={turn.at}>
      <AnswerText text={turn.text} citations={turn.citations} onNavigate={onNavigate} onCite={onCite} />
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[12.5px] text-r-muted">
        {turn.stopped && <StoppedBadge />}
        <button
          type="button"
          onClick={copy}
          data-testid="ask-copy"
          data-key={turn.at}
          className="-ml-2 inline-flex min-h-9 items-center gap-1 rounded-full px-2 transition hover:bg-r-line/60 eink:hover:bg-transparent hover:text-r-ink"
        >
          <Copy className="size-3.5" aria-hidden />
          {t`Copy`}
        </button>
        {voice?.canListen && <ListenButton voice={voice} index={index} text={turn.text} />}
        {canSave && !turn.stopped && <SaveToJournal ask={ask} index={index} bookSlug={bookSlug} at={turn.at} />}
        <ReportAnswer surface="ask" text={plainAnswer(turn.text)} />
      </div>
    </li>
  )
}

function Turn({
  turn,
  index,
  ask,
  voice,
  bookSlug,
  quizzes,
  provider,
  onNavigate,
  onCite,
  canSave,
}: {
  turn: ThreadTurn
  index: number
  ask: AskState
  voice?: AskVoice
  bookSlug: string
  /** Whether a quiz leads to another, which needs a page to be asked from. */
  quizzes: boolean
  provider: AiProvider
  onNavigate?: () => void
  onCite?: (href: string) => boolean
  /** Whether "Save to journal" is offered: signed in, under an answer that finished. */
  canSave: boolean
}) {
  const { t, i18n } = useLingui()
  if (turn.role === 'user') return <Question text={turn.text} />
  if (turn.study?.kind === 'quiz') {
    return (
      <QuizTurn
        study={turn.study}
        bookSlug={bookSlug}
        busy={ask.busy}
        marks={ask.quizMarks}
        provider={provider}
        onPick={(question, choice) => ask.pick(index, question, choice)}
        onNewQuiz={quizzes ? () => void ask.ask(t(QUIZ_QUESTION), null, { action: 'quiz' }) : undefined}
        onFollowUp={
          quizzes ? (followUp) => void ask.ask(t(FOLLOW_UP_QUESTION), null, { action: 'quiz', followUp }) : undefined
        }
        onGuide={quizzes ? () => writeGuide(i18n, ask) : undefined}
        onNavigate={onNavigate}
      />
    )
  }
  if (turn.study?.kind === 'cards') return <CardsTurn study={turn.study} bookSlug={bookSlug} onNavigate={onNavigate} />
  return (
    <AnswerTurn
      turn={turn}
      index={index}
      ask={ask}
      voice={voice}
      bookSlug={bookSlug}
      onNavigate={onNavigate}
      onCite={onCite}
      canSave={canSave}
    />
  )
}

/** Asks for a study guide, which goes no further than the reader whatever the whole-book switch says. */
const writeGuide = (i18n: I18n, ask: AskState) =>
  void ask.ask(i18n._(GUIDE_QUESTION), null, { action: 'guide', upToPage: true })

type SaveState = 'idle' | 'saving' | 'saved'

const SAVE_LABELS: Record<SaveState, MessageDescriptor> = {
  idle: msg`Save to journal`,
  saving: msg`Saving…`,
  saved: msg`Saved to journal`,
}

/** Saves an answer, with its question, to the book's journal: "Saving…", then "Saved to journal", or why not. */
function SaveToJournal({ ask, index, bookSlug, at }: { ask: AskState; index: number; bookSlug: string; at: number }) {
  const { t } = useLingui()
  const toast = useToast()
  const [state, setState] = useState<SaveState>('idle')
  const save = async () => {
    const entry = journalEntryFor(bookSlug, ask.thread.turns, index)
    if (!entry) return
    setState('saving')
    const result = await addJournalEntry(entry)
    setState(result.ok ? 'saved' : 'idle')
    toast(t(result.ok ? SAVE_LABELS.saved : savedProblemText(result.problem)))
  }
  return (
    <button
      type="button"
      onClick={save}
      disabled={state !== 'idle'}
      data-testid="ask-save-journal"
      data-key={at}
      className="inline-flex min-h-9 items-center gap-1 rounded-full px-2 transition hover:bg-r-line/60 eink:hover:bg-transparent hover:text-r-ink disabled:hover:bg-transparent"
    >
      {state === 'saved' ? (
        <Check className="size-3.5" aria-hidden />
      ) : (
        <NotebookPen className="size-3.5" aria-hidden />
      )}
      {t(SAVE_LABELS[state])}
    </button>
  )
}

function ListenButton({ voice, index, text }: { voice: AskVoice; index: number; text: string }) {
  const { t } = useLingui()
  const playing = voice.turn.phase === 'speaking' && voice.turn.listen === index
  return (
    <button
      type="button"
      onClick={() => voice.listen(index, text)}
      aria-pressed={playing}
      data-testid="ask-answer-listen"
      data-key={index}
      className="inline-flex min-h-9 items-center gap-1 rounded-full px-2 transition hover:bg-r-line/60 eink:hover:bg-transparent hover:text-r-ink"
    >
      {playing ? <Square className="size-3 fill-current" aria-hidden /> : <Volume2 className="size-3.5" aria-hidden />}
      {playing ? t`Stop` : t`Listen`}
    </button>
  )
}

/** Sends a suggestion's question in the page's language, or starts one for the reader to finish. */
function choose(i18n: I18n, suggestion: Suggestion, ask: AskState, onStart: (text: string) => void) {
  if (suggestion.kind === 'start') return onStart(`${i18n._(suggestion.text)} `)
  void ask.ask(i18n._(suggestion.question), null, { highlights: suggestion.highlights, action: suggestion.action })
}

/** What an empty conversation says Ask is for here, and whether its answers link to where they come from. */
function introText({ listening, cites }: { listening: boolean; cites: boolean }): MessageDescriptor {
  if (listening)
    return cites
      ? msg`Ask about what you’ve heard. Answers link to the place they come from.`
      : msg`Ask about what you’ve heard.`
  return cites ? msg`Ask about what you’ve read. Answers link to the pages they use.` : msg`Ask about what you’ve read.`
}

function Suggestions({
  place,
  ask,
  onStart,
  onFocusQuestion,
  onNavigate,
  highlightPages,
  noPrompts,
  citesPages,
  signedIn,
}: {
  place: AskPlace
  ask: AskState
  onStart: (text: string) => void
  onFocusQuestion: () => void
  onNavigate?: () => void
  highlightPages: readonly number[]
  noPrompts: boolean
  citesPages: boolean
  /** Signed in: the reader's quiz results in this book are listed below the suggestions. */
  signedIn: boolean
}) {
  const { t, i18n } = useLingui()
  const listening = place.kind === 'listening'
  const highlights = ask.thread.wholeBook
    ? highlightPages.length
    : highlightPages.filter((page) => page <= place.page).length
  const chip =
    'block w-full rounded-xl border border-r-line px-3.5 py-2.5 text-left text-[14px] transition hover:border-r-accent/60 disabled:opacity-50'
  const list = listening
    ? listeningSuggestions()
    : suggestions({
        chapterIndex: place.chapterIndex,
        hasCode: place.hasCode,
        highlights,
        wholeBook: ask.thread.wholeBook,
        tutor: ask.thread.tutor === true,
      })
  return (
    <div className="space-y-2">
      <p className="mb-3 text-[13.5px] text-r-muted" data-testid="ask-intro">
        {t(introText({ listening, cites: citesPages }))}
      </p>
      {list.map((suggestion) => (
        <button
          key={suggestion.id}
          type="button"
          className={chip}
          onClick={() => choose(i18n, suggestion, ask, onStart)}
          data-testid="ask-suggestion"
          data-key={suggestion.id}
        >
          {suggestion.id === 'quiz' && <ListChecks className="mr-2 -mt-0.5 inline size-4 text-r-muted" aria-hidden />}
          {suggestion.id === 'flashcards' && <Layers className="mr-2 -mt-0.5 inline size-4 text-r-muted" aria-hidden />}
          {t(suggestion.label)}
          {suggestion.kind === 'ask' && suggestion.hint && (
            <span className="mt-0.5 block text-[12.5px] text-r-muted">{t(suggestion.hint)}</span>
          )}
        </button>
      ))}
      {noPrompts && (
        <p className="pt-2 text-[13px] text-r-muted" data-testid="ask-prompts-hint">
          {t(PROMPTS_HINT)}{' '}
          <Link
            to="/account/prompts"
            className="font-medium text-r-accent underline-offset-2 hover:underline"
            data-testid="ask-prompts-add"
          >
            {t`Your prompts`}
          </Link>
        </p>
      )}
      {place.position && (
        <QuizResults
          book={place.book}
          position={place.position}
          enabled={signedIn && ask.active}
          reloadKey={ask.savedResults}
          busy={ask.busy}
          onDeleted={onFocusQuestion}
          onNavigate={onNavigate}
          onWriteGuide={() => writeGuide(i18n, ask)}
          onFollowUp={(followUp) => void ask.ask(t(FOLLOW_UP_QUESTION), null, { action: 'quiz', followUp })}
        />
      )}
    </div>
  )
}

function QuickQuestions({ place, ask, onStart }: { place: AskPlace; ask: AskState; onStart: (text: string) => void }) {
  const { t, i18n } = useLingui()
  const list =
    place.kind === 'listening'
      ? listeningSuggestions()
      : quickQuestions({ chapterIndex: place.chapterIndex, wholeBook: ask.thread.wholeBook })
  return (
    <fieldset aria-label={t`Quick questions`} className="flex min-w-0 flex-wrap gap-2">
      {list.map((quickQuestion) => (
        <button
          key={quickQuestion.id}
          type="button"
          onClick={() => choose(i18n, quickQuestion, ask, onStart)}
          data-testid="ask-quick-question"
          data-key={quickQuestion.id}
          className="inline-flex min-h-9 items-center rounded-full border border-r-line px-3.5 text-[13px] transition hover:border-r-accent/60 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t(quickQuestion.label)}
        </button>
      ))}
    </fieldset>
  )
}

function QuotedPassage({ quote, onClear }: { quote: string; onClear?: () => void }) {
  const { t } = useLingui()
  return (
    <figure className="mb-2 flex items-start gap-2 rounded-xl border border-r-line bg-r-paper py-2 pr-1 pl-3">
      <div className="min-w-0 flex-1">
        <figcaption className="text-[11.5px] font-medium tracking-wide text-r-muted uppercase">
          {t`Asking about`}
        </figcaption>
        <blockquote
          data-testid="ask-quote"
          className="mt-0.5 line-clamp-3 font-serif text-[13.5px] leading-snug text-r-ink"
        >
          {quote}
        </blockquote>
      </div>
      <button
        type="button"
        onClick={onClear}
        aria-label={t`Remove the quoted passage`}
        data-testid="ask-quote-remove"
        className="grid size-9 shrink-0 place-items-center rounded-full text-r-muted transition hover:bg-r-line/60 eink:hover:bg-transparent hover:text-r-ink"
      >
        <X className="size-4" aria-hidden />
      </button>
    </figure>
  )
}

function ComposerFooter({ noteId, provider, count }: { noteId: string; provider: AiProvider; count: number }) {
  const { t, i18n } = useLingui()
  const providerLabel = providerName(provider)
  const numbers = new Intl.NumberFormat(intlLocale(i18n.locale))
  return (
    <div className="mt-1.5 flex items-start justify-between gap-3 text-[12px] text-r-muted">
      <p id={noteId} data-testid="ask-privacy">
        {provider === 'compatible'
          ? t`Your question and the book’s text are sent to your endpoint.`
          : t`Your question and the book’s text are sent to ${providerLabel} with your API key.`}
      </p>
      {count >= COUNT_FROM && (
        <p
          aria-live="polite"
          data-testid="ask-count"
          className={cn('shrink-0 tabular', count >= QUESTION_MAX && 'text-r-ink')}
        >
          {numbers.format(count)} / {numbers.format(QUESTION_MAX)}
        </p>
      )}
    </div>
  )
}

function useAutoResizeTextarea(ref: RefObject<HTMLTextAreaElement | null>, value: string) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure when the text changes
  useEffect(() => {
    const box = ref.current
    if (!box) return
    box.style.height = 'auto'
    const line = Number.parseFloat(getComputedStyle(box).lineHeight) || 22
    box.style.height = `${Math.min(box.scrollHeight, line * 6 + 20)}px`
  }, [value])
}

function SendOrStopButton({
  busy,
  canSend,
  onSend,
  onStop,
}: {
  busy: boolean
  canSend: boolean
  onSend: () => void
  onStop: () => void
}) {
  const { t } = useLingui()
  if (busy) {
    return (
      <button
        type="button"
        onClick={onStop}
        aria-label={t`Stop the answer`}
        data-testid="ask-stop"
        className="grid size-9 shrink-0 place-items-center rounded-full border border-r-line text-r-ink transition hover:border-r-accent/60"
      >
        <Square className="size-3.5 fill-current" aria-hidden />
      </button>
    )
  }
  return (
    <button
      type="button"
      onClick={onSend}
      disabled={!canSend}
      aria-label={t`Send question`}
      data-testid="ask-send"
      className="grid size-9 shrink-0 place-items-center rounded-full bg-r-accent text-r-paper transition hover:brightness-105 disabled:opacity-40"
    >
      <ArrowUp className="size-4.5" aria-hidden />
    </button>
  )
}

function QuestionBox({
  place,
  onStart,
  ask,
  voice,
  question,
  setQuestion,
  box: ref,
  quote,
  onClearQuote,
  prompts,
  provider,
}: {
  place: AskPlace
  /** Puts the start of a question in the box for the reader to finish. */
  onStart: (text: string) => void
  ask: AskState
  voice?: AskVoice
  question: string
  setQuestion: (text: string) => void
  box: RefObject<HTMLTextAreaElement | null>
  quote: string | null
  onClearQuote?: () => void
  prompts: readonly AskPromptChoice[]
  provider: AiProvider
}) {
  const { t } = useLingui()
  const id = useId()
  const fitting = promptsFor(prompts, quote !== null)
  const quick = ask.thread.turns.length > 0
  const count = codePointCount(question)
  useAutoResizeTextarea(ref, question)

  const listening = voice?.turn.phase === 'listening'
  const send = () => {
    if (ask.busy || !question.trim() || count > QUESTION_MAX) return
    voice?.typedSend()
    void ask.ask(question, quote)
    setQuestion('')
    onClearQuote?.()
  }

  const run = (prompt: AskPromptChoice) => {
    if (ask.busy) return
    void ask.ask(prompt.name, quote, { prompt: prompt.id })
    onClearQuote?.()
  }

  return (
    <div className="border-t border-r-line px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))]" data-ask-question>
      {!ask.busy && (quick || fitting.length > 0) && (
        <div className="mb-2 flex min-w-0 flex-wrap gap-2">
          {fitting.length > 0 && <PromptsMenu prompts={fitting} hasQuote={quote !== null} onRun={run} />}
          {quick && <QuickQuestions place={place} ask={ask} onStart={onStart} />}
        </div>
      )}
      {quote && <QuotedPassage quote={quote} onClear={onClearQuote} />}
      {voice?.supported && <VoiceNotices voice={voice} />}
      <label htmlFor={id} className="sr-only">
        {t`Your question about this book`}
      </label>
      <div className="flex items-end gap-2 rounded-2xl border border-r-line bg-r-paper px-3 py-2 focus-within:border-r-accent">
        <textarea
          id={id}
          ref={ref}
          rows={1}
          value={listening ? voice.turn.heard : question}
          readOnly={listening}
          maxLength={QUESTION_MAX}
          placeholder={ask.thread.tutor ? t`Ask, or answer the tutor` : t`Ask a question about the book`}
          aria-describedby={`${id}-note`}
          data-testid="ask-question-input"
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              send()
            }
          }}
          className="max-h-[calc(6lh+20px)] min-h-6 flex-1 resize-none bg-transparent py-1 text-[16px] leading-[1.45] text-r-ink outline-none placeholder:text-r-muted md:text-[15px]"
        />
        {voice?.supported && <MicButton voice={voice} busy={ask.busy} />}
        <SendOrStopButton busy={ask.busy} canSend={Boolean(question.trim())} onSend={send} onStop={ask.stop} />
      </div>
      <ComposerFooter noteId={`${id}-note`} provider={provider} count={count} />
    </div>
  )
}
