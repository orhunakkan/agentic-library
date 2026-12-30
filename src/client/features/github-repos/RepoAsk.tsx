import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { ArrowUp, Square, Trash2, X } from 'lucide-react'
import { type FormEvent, type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { getAskSetup } from '~/server/account-functions'
import { questionWithQuote, type ThreadTurn } from '~/shared/ask/thread'
import type { RepoView } from '~/shared/github-repos/contract'
import { type AiProvider, aiModelName } from '~/shared/lib/ai-models'
import { codePointCount } from '~/shared/lib/code-point-count'
import { ReportAnswer } from '../ai-reports/ReportAnswer'
import { AnswerText } from '../ask/AnswerText'
import { AskFailureNotice } from '../ask/AskFailureNotice'
import { plainAnswer } from '../ask/answer-format'
import { type AskProblem, historyFor, QUESTION_MAX } from '../ask/ask-client'
import { canRetry, problemMessage } from '../ask/ask-problems'
import {
  type RepoAnswer,
  type RepoAskProblem,
  readAnswer,
  repoAskMessage,
  repoThread,
  sendRepoQuestion,
  setRepoThread,
} from './repo-ask-client'
import { shortSha } from './repo-messages'

type Setup = Awaited<ReturnType<typeof getAskSetup>>

/** A request to open the panel: with a passage to ask about, and a question to send at once (Explain). */
export interface RepoAskOpen {
  id: number
  quote: string | null
  question: string | null
}

/** The question Explain sends with a passage of code, in the page's language. */
export const EXPLAIN_QUESTION = msg`Explain this.`

interface Pending extends RepoAnswer {
  question: string
  quote: string | null
}

interface Failure {
  problem: RepoAskProblem
  retryAt?: string
  question: string
  quote: string | null
}

type Blocker = 'signed_out' | 'no_key'

function blockedBy(setup: Setup | null): Blocker | null {
  if (!setup) return null
  if (!setup.signedIn) return 'signed_out'
  return setup.hasKey && setup.provider !== 'compatible' ? null : 'no_key'
}

/** Appends a completed or stopped user/assistant exchange to the thread when the answer is non-empty. */
function appendExchange(
  turns: readonly ThreadTurn[],
  {
    question,
    quote,
    startedAt,
    answer,
    stopped,
  }: { question: string; quote: string | null; startedAt: number; answer: RepoAnswer; stopped: boolean },
): readonly ThreadTurn[] | null {
  if (!answer.text.trim()) return null
  const userTurn: ThreadTurn = { role: 'user', text: questionWithQuote(question, quote), citations: [], at: startedAt }
  const assistantTurn: ThreadTurn = {
    role: 'assistant',
    ...answer,
    at: Date.now(),
    ...(stopped ? { stopped: true as const } : {}),
  }
  return [...turns, userTurn, assistantTurn]
}

/** Manages Ask setup, per-repository thread state, SSE streaming, cancellation, and thread clearing. */
function useRepoAskSession(repoId: string, path: string | null, onAccepted: () => void) {
  const [setup, setSetup] = useState<Setup | null>(null)
  const [turns, setTurns] = useState<readonly ThreadTurn[]>(() => repoThread(repoId))
  const [pending, setPending] = useState<Pending | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  const abort = useRef<AbortController | null>(null)
  const turnsRef = useRef(turns)
  turnsRef.current = turns

  useEffect(() => {
    let live = true
    getAskSetup()
      .then((result) => live && setSetup(result))
      .catch(() => live && setSetup({ signedIn: false }))
    return () => {
      live = false
      abort.current?.abort()
    }
  }, [])

  const keep = useCallback(
    (next: readonly ThreadTurn[]) => {
      setTurns(next)
      setRepoThread(repoId, next)
    },
    [repoId],
  )

  const send = useCallback(
    async (text: string, asked: string | null) => {
      const trimmed = text.trim()
      if (!trimmed || abort.current) return
      const controller = new AbortController()
      abort.current = controller
      setFailure(null)
      onAccepted()
      setPending({ question: trimmed, quote: asked, text: '', citations: [] })
      const fail = (problem: RepoAskProblem, retryAt?: string) =>
        setFailure({ problem, question: trimmed, quote: asked, ...(retryAt ? { retryAt } : {}) })
      const startedAt = Date.now()
      const save = (answer: RepoAnswer, stopped: boolean) => {
        const next = appendExchange(turnsRef.current, { question: trimmed, quote: asked, startedAt, answer, stopped })
        if (next) keep(next)
      }
      let latest: RepoAnswer = { text: '', citations: [] }
      try {
        const result = await sendRepoQuestion(
          repoId,
          { path, question: trimmed, quote: asked, history: historyFor(turnsRef.current) },
          controller.signal,
        )
        if (!result.ok) return fail(result.problem, result.retryAt)
        const read = await readAnswer(result.events, (answer) => {
          latest = answer
          setPending({ question: trimmed, quote: asked, ...answer })
        })
        if (read.problem) fail(read.problem)
        else save(read.answer, false)
      } catch {
        if (controller.signal.aborted) save(latest, true)
        else fail('failed')
      } finally {
        abort.current = null
        setPending(null)
      }
    },
    [repoId, path, keep, onAccepted],
  )

  const stop = useCallback(() => abort.current?.abort(), [])
  const clear = useCallback(() => keep([]), [keep])

  return { setup, turns, pending, failure, send, stop, clear }
}

/**
 * Ask about a saved repository: a thread kept in memory per repository, on the reader's own key. Questions are about
 * the open path, at the commit the page shows, and citations link to the files they cite.
 */
export function RepoAsk({
  repo,
  path,
  opened,
  active,
}: {
  repo: RepoView
  path: string | null
  opened: RepoAskOpen
  /** Whether its tab shows, so a request to open it takes the focus only then. */
  active: boolean
}) {
  const { t } = useLingui()
  const [question, setQuestion] = useState('')
  const [quote, setQuote] = useState<string | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const clearComposer = useCallback(() => {
    setQuestion('')
    setQuote(null)
  }, [])
  const { setup, turns, pending, failure, send, stop, clear } = useRepoAskSession(repo.id, path, clearComposer)

  // biome-ignore lint/correctness/useExhaustiveDependencies: each new request to open is the trigger, by its id.
  useEffect(() => {
    if (opened.question && opened.quote) {
      void send(opened.question, opened.quote)
      return
    }
    if (opened.quote) setQuote(opened.quote)
    if (active) requestAnimationFrame(() => box.current?.focus())
  }, [opened.id])

  const blocked = blockedBy(setup)
  const provider: AiProvider = setup?.signedIn ? setup.provider : 'anthropic'
  const tooLong = codePointCount(question) > QUESTION_MAX
  const commit = shortSha(repo.commit)

  return (
    <div data-tone="default" className="flex h-full min-h-0 flex-col bg-surface text-ink">
      <AskHeader setup={setup} blocked={blocked} canClear={!blocked && turns.length > 0} onClear={clear} />

      {blocked ? (
        <AskBlocked blocked={blocked} provider={provider} />
      ) : (
        <>
          <p className="border-b border-line px-5 py-2.5 text-[13px] break-all text-muted" data-testid="repo-ask-scope">
            {path ? t`Asking about ${path}, at commit ${commit}` : t`Asking about the repository, at commit ${commit}`}
          </p>
          <Thread
            turns={turns}
            pending={pending}
            failure={failure}
            provider={provider}
            onRetry={() => failure && void send(failure.question, failure.quote)}
          />
          <QuestionForm
            inputRef={box}
            question={question}
            quote={quote}
            pending={pending !== null}
            tooLong={tooLong}
            onQuestionChange={setQuestion}
            onRemoveQuote={() => setQuote(null)}
            onSubmit={() => void send(question, quote)}
            onStop={stop}
          />
        </>
      )}
    </div>
  )
}

function AskHeader({
  setup,
  blocked,
  canClear,
  onClear,
}: {
  setup: Setup | null
  blocked: Blocker | null
  canClear: boolean
  onClear: () => void
}) {
  const { t } = useLingui()
  return (
    <div className="flex items-center gap-1 border-b border-line py-2 pr-2 pl-5">
      <div className="min-w-0 flex-1">
        <h2 className="font-semibold text-ink">{t`Ask about this repository`}</h2>
        {setup?.signedIn && !blocked && (
          <Link
            to="/account/api-keys"
            hash="model"
            className="block truncate text-[12px] text-muted underline-offset-2 hover:text-ink hover:underline"
            data-testid="repo-ask-model"
          >
            {setup.model === 'compatible' ? t`Your endpoint` : aiModelName(setup.model)}
          </Link>
        )}
      </div>
      {canClear && (
        <button
          type="button"
          onClick={onClear}
          data-testid="repo-ask-clear"
          className="inline-flex h-11 items-center gap-1.5 rounded-full px-3 text-[13px] text-muted transition hover:bg-panel hover:text-ink"
        >
          <Trash2 className="size-4" aria-hidden />
          {t`Clear`}
        </button>
      )}
    </div>
  )
}

function AskBlocked({ blocked, provider }: { blocked: Blocker; provider: AiProvider }) {
  const { t } = useLingui()
  return (
    <div className="space-y-4 px-5 py-6 text-[14.5px] leading-relaxed">
      <p data-testid="repo-ask-blocked">
        {provider === 'compatible' ? t(repoAskMessage('no_key', provider)) : t(problemMessage(blocked, provider))}
      </p>
      <Link
        to="/account/api-keys"
        className="inline-flex h-11 items-center rounded-xl bg-accent px-5 text-[14.5px] font-semibold text-on-accent transition hover:brightness-105"
        data-testid="repo-ask-add-key"
      >
        {provider === 'compatible' ? t`Choose a model` : t`Add an API key`}
      </Link>
    </div>
  )
}

interface QuestionFormProps {
  inputRef: RefObject<HTMLTextAreaElement | null>
  question: string
  quote: string | null
  pending: boolean
  tooLong: boolean
  onQuestionChange: (value: string) => void
  onRemoveQuote: () => void
  onSubmit: () => void
  onStop: () => void
}

function QuestionForm({
  inputRef,
  question,
  quote,
  pending,
  tooLong,
  onQuestionChange,
  onRemoveQuote,
  onSubmit,
  onStop,
}: QuestionFormProps) {
  const { t } = useLingui()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSubmit()
  }
  return (
    <form onSubmit={submit} className="border-t border-line px-4 pt-3 pb-4">
      {quote && (
        <div
          className="mb-2 flex items-start gap-2 rounded-lg border border-line bg-inset px-3 py-2 text-[13px]"
          data-testid="repo-ask-quote"
        >
          <p className="line-clamp-3 min-w-0 flex-1 text-body">“{quote}”</p>
          <button
            type="button"
            onClick={onRemoveQuote}
            aria-label={t`Remove the passage`}
            className="grid size-6 shrink-0 place-items-center rounded-full text-muted hover:bg-panel hover:text-ink"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </div>
      )}
      <div className="flex items-end gap-2">
        <textarea
          ref={inputRef}
          value={question}
          onChange={(event) => onQuestionChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) submit(event)
          }}
          rows={2}
          aria-label={t`Your question about the repository`}
          aria-invalid={tooLong || undefined}
          placeholder={quote ? t`Ask about this passage` : t`Ask about the code or the docs`}
          data-testid="repo-ask-question"
          className="min-h-11 flex-1 resize-none rounded-xl border border-line bg-inset px-3 py-2 text-[14.5px] text-ink placeholder:text-subtle focus-visible:border-accent-line focus-visible:outline-none"
        />
        {pending ? (
          <button
            type="button"
            onClick={onStop}
            aria-label={t`Stop the answer`}
            data-testid="repo-ask-stop"
            className="grid size-11 shrink-0 place-items-center rounded-full border border-line text-ink transition hover:bg-panel"
          >
            <Square className="size-4" aria-hidden />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!question.trim() || tooLong}
            aria-label={t`Send the question`}
            data-testid="repo-ask-send"
            className="grid size-11 shrink-0 place-items-center rounded-full bg-accent text-on-accent transition hover:brightness-105 disabled:opacity-40"
          >
            <ArrowUp className="size-5" aria-hidden />
          </button>
        )}
      </div>
    </form>
  )
}

/** GitHub's problems as the nearest of Ask's, for what the notice offers: neither links to API keys. */
const askProblemOf = (problem: RepoAskProblem): AskProblem =>
  problem === 'github_busy' || problem === 'github_unavailable' ? 'failed' : problem

function Question({ text }: { text: string }) {
  const { t } = useLingui()
  return (
    <li className="ml-8 flex justify-end" data-testid="repo-ask-asked">
      <p className="rounded-2xl rounded-br-md bg-accent/12 px-3.5 py-2 text-[14.5px] leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">
        <span className="sr-only">{t`You asked:`} </span>
        {text}
      </p>
    </li>
  )
}

function AssistantTurn({ turn }: { turn: ThreadTurn }) {
  const { t } = useLingui()
  return (
    <li data-testid="repo-ask-answer">
      <AnswerText text={turn.text} citations={turn.citations} />
      {turn.stopped && <p className="mt-1 text-[13px] text-muted">{t`Stopped.`}</p>}
      {turn.text.trim() && (
        <div className="mt-1 -ml-2">
          <ReportAnswer surface="repo" text={plainAnswer(turn.text)} site />
        </div>
      )}
    </li>
  )
}

function threadStatus(pending: Pending | null, failureText: string | null, readingText: string): string {
  if (pending) return pending.text ? '' : readingText
  if (failureText) return failureText
  return ''
}

function Thread({
  turns,
  pending,
  failure,
  provider,
  onRetry,
}: {
  turns: readonly ThreadTurn[]
  pending: Pending | null
  failure: Failure | null
  provider: AiProvider
  onRetry: () => void
}) {
  const { t, i18n } = useLingui()
  const scroller = useRef<HTMLDivElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolls on each change of the thread or answer.
  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [turns.length, pending?.text, failure])

  const failureMessage = failure ? repoAskMessage(failure.problem, provider, failure.retryAt, i18n.locale) : null
  const status = threadStatus(pending, failureMessage ? t(failureMessage) : null, t`Reading the repository…`)
  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 text-[14.5px]">
      {turns.length === 0 && !pending && !failure ? (
        <p className="leading-relaxed text-muted" data-testid="repo-ask-empty">
          <Trans>
            Ask about the code or the docs. Answers use the file list, the README and what you have open, and Ask can
            read other files when it needs them.
          </Trans>
        </p>
      ) : (
        <ol className="space-y-4" aria-label={t`Questions and answers`}>
          {turns.map((turn) =>
            turn.role === 'user' ? (
              <Question key={`user-${turn.at}`} text={turn.text} />
            ) : (
              <AssistantTurn key={`answer-${turn.at}`} turn={turn} />
            ),
          )}
          {pending && (
            <>
              <Question text={questionWithQuote(pending.question, pending.quote)} />
              <li data-testid="repo-ask-pending">
                {pending.text ? (
                  <AnswerText text={pending.text} citations={pending.citations} />
                ) : (
                  <p className="animate-pulse text-muted">{t`Reading the repository…`}</p>
                )}
              </li>
            </>
          )}
          {failure && failureMessage && (
            <AskFailureNotice
              failure={{ problem: askProblemOf(failure.problem), action: null }}
              text={failureMessage}
              retryable={failure.problem === 'github_unavailable' || canRetry(askProblemOf(failure.problem))}
              onRetry={onRetry}
              provider={provider}
            />
          )}
        </ol>
      )}
      <p className="sr-only" role="status" data-testid="repo-ask-status">
        {status}
      </p>
    </div>
  )
}
