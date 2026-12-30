import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { Sparkles } from 'lucide-react'
import { type ReactNode, useId, useRef, useState } from 'react'
import { Button, Notice } from '~/client/features/account/ui'
import { DialogTitle, Modal } from '~/client/features/admin/ConfirmDialog'
import { ReportAnswer } from '~/client/features/ai-reports/ReportAnswer'
import { problemMessage } from '~/client/features/ask/ask-problems'
import { SaveCardButton, useCardSaves } from '~/client/features/ask/SaveCardButton'
import { intlLocale } from '~/shared/i18n/intl-locale'
import type { AiProvider } from '~/shared/lib/ai-models'
import { isOneOf } from '~/shared/lib/json-shape'
import type { PageText } from '~/shared/notes/ai-contract'
import type { NoteLinkView } from '~/shared/notes/contract'
import type { Stroke } from '~/shared/notes/format'
import { NOTE_TURNS_MAX } from '~/shared/notes/limits'
import { CopyButton } from './CopyButton'
import type { EditorPage } from './history'
import { type AnsweredQuestion, Answers, AskForm } from './NoteQuestions'
import { type KnownText, pagesToRead, runReads, untilStopped } from './note-ai-loop'
import {
  askNote,
  type NoteAiFailure,
  type NoteCardsValue,
  noteCards,
  readPageText,
  summariseNote,
} from './notes-ai-client'

/**
 * Why a read, a task of the dialog or the saving of a page's text stopped: a refusal, a note whose changes couldn't be
 * saved first, or ink drawn on the page while its text was being saved.
 */
export type NoteAiStop = NoteAiFailure | { ok: false; problem: 'unsaved' | 'redrawn' }

const NO_BOOK = msg`Flashcards belong to a book. This works for notes started from a book’s page or a highlight.`

/** The problems Ask has words for, said as Ask says them for the reader's provider. */
const ASK_PROBLEMS = ['key_rejected', 'billing', 'busy', 'unreachable', 'failed', 'invalid'] as const

type NoteOwnProblem = Exclude<NoteAiStop['problem'], (typeof ASK_PROBLEMS)[number] | 'no_key' | 'rate'>

/** What the note's own problems say. A stopped request is never shown, but reads as a failure if it is. */
export const NOTE_TEXT: Record<NoteOwnProblem, MessageDescriptor> = {
  unsaved: msg`This note couldn’t be saved, so its pages can’t be read yet. Reload the note and try again.`,
  no_vision: msg`Your model didn’t read the page. If you use your own endpoint, choose a model that reads images.`,
  bad_format: msg`The answer didn’t come back in a form Folio can read. Try again.`,
  unread: msg`A page changed while it was being read. Try again.`,
  empty: msg`There’s no handwriting on this note to read yet.`,
  no_book: NO_BOOK,
  not_found: msg`This note or page isn’t there any more. It may have been changed on another device.`,
  signed_out: msg`Sign in again to use AI on your notes.`,
  offline: msg`Folio couldn’t be reached. Check your connection and try again.`,
  too_long: msg`This note is more than your model can read at once.`,
  stopped: msg`Couldn’t get an answer. Try again.`,
  conflict: msg`This note was changed in another tab or on another device, so the text wasn’t saved. Copy what you want to keep, then reload the note.`,
  changed: msg`This page’s text was changed in another tab or on another device. Check it, then try again.`,
  redrawn: msg`You wrote on this page while its text was being saved, so the text wasn’t saved. Check that it still matches, then save it again.`,
  limited: msg`You’ve saved a lot in the last minute. Wait a moment, then try again.`,
}

/** What a stop says, with a link to API keys for a reader with no key or endpoint. */
export function NoteAiProblemText({ stop, provider }: { stop: NoteAiStop; provider: AiProvider }): ReactNode {
  const { t, i18n } = useLingui()
  if (stop.problem === 'no_key')
    return (
      <Trans>
        AI needs your own key or endpoint.{' '}
        <Link to="/account/api-keys" className="font-medium underline underline-offset-2">
          Add a key or endpoint
        </Link>
      </Trans>
    )
  if (stop.problem === 'rate') {
    /** A 24-hour clock time such as 14:05, in the device's own zone. */
    const time = new Date(stop.retryAt).toLocaleTimeString(intlLocale(i18n.locale), {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    return t`You’ve used AI on notes a lot this hour. Try again at ${time}.`
  }
  if (isOneOf(stop.problem, ASK_PROBLEMS)) return t(problemMessage(stop.problem, provider))
  return t(NOTE_TEXT[stop.problem])
}

/** What the dialog says is sent, and to whom: the reader's provider on their key, or their own endpoint. */
const SENT_TEXT: Record<AiProvider, MessageDescriptor> = {
  anthropic: msg`Folio draws each page as an image and sends it to Anthropic on your key. If the page changed after you corrected its text, your text goes with the image. The text that comes back is kept with the note. A question goes there too, with the text of the pages and your earlier questions and their answers.`,
  openai: msg`Folio draws each page as an image and sends it to OpenAI on your key. If the page changed after you corrected its text, your text goes with the image. The text that comes back is kept with the note. A question goes there too, with the text of the pages and your earlier questions and their answers.`,
  gemini: msg`Folio draws each page as an image and sends it to Google on your Gemini key. If the page changed after you corrected its text, your text goes with the image. The text that comes back is kept with the note. A question goes there too, with the text of the pages and your earlier questions and their answers.`,
  compatible: msg`Folio draws each page as an image and sends it to your own endpoint. If the page changed after you corrected its text, your text goes with the image. The text that comes back is kept with the note. A question goes there too, with the text of the pages and your earlier questions and their answers.`,
}

/** The summary of the note's pages, with Copy and Report. */
function NoteSummary({ summary }: { summary: string }) {
  const { t } = useLingui()
  return (
    <section className="mt-5" aria-label={t`Summary`}>
      <p
        className="max-h-[45vh] overflow-y-auto text-[14.5px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]"
        data-testid="note-ai-summary-text"
      >
        {summary}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <CopyButton text={summary} testId="note-ai-copy" statusTestId="note-ai-copied" />
        <ReportAnswer key={summary} surface="note" text={summary} site />
      </div>
    </section>
  )
}

/** The cards a note's text gave, each saved to the note's book at its place, one at a time or all together. */
function NoteCards({ value }: { value: NoteCardsValue }) {
  const { t } = useLingui()
  const saves = useCardSaves(value.cards.length)
  const request = (card: { front: string; back: string }) => ({
    book: value.book.slug,
    front: card.front,
    back: card.back,
    position: value.position,
    origin: 'note' as const,
  })
  const { saved } = saves
  const bookTitle = value.book.title
  return (
    <section className="mt-5" aria-label={t`Flashcards`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13.5px] text-muted">
          <Trans>For {bookTitle}</Trans>
        </p>
        {saved === value.cards.length ? (
          <p className="text-[13.5px]" role="status" data-testid="cards-saved">
            <Trans>Saved {saved}</Trans>
          </p>
        ) : (
          <button
            type="button"
            onClick={() => void saves.saveAll(value.cards.map(request))}
            disabled={saves.savingAll}
            data-testid="cards-save-all"
            className="inline-flex h-9 items-center rounded-full border border-line px-3.5 text-[13px] font-medium transition hover:border-accent/60 disabled:opacity-50"
          >
            {saves.savingAll ? t`Saving…` : t`Save all`}
          </button>
        )}
      </div>
      <ul className="mt-2.5 max-h-[45vh] space-y-2.5 overflow-y-auto">
        {value.cards.map((card, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the cards never move; the index is the card's place
          <li key={i} className="rounded-xl border border-line px-3.5 py-2.5" data-testid="note-ai-card">
            <p className="text-[14.5px] leading-snug font-semibold [overflow-wrap:anywhere]">{card.front}</p>
            <p className="mt-1 text-[14px] leading-snug [overflow-wrap:anywhere]">{card.back}</p>
            <SaveCardButton
              state={saves.states[i] ?? { state: 'idle' }}
              label={t`Save`}
              onSave={() => void saves.save(i, request(card))}
            />
          </li>
        ))}
      </ul>
      <div className="mt-1 -ml-2">
        <ReportAnswer
          surface="note"
          text={value.cards.map(({ front, back }) => `${front}\n${back}`).join('\n\n')}
          site
        />
      </div>
    </section>
  )
}

type Task = 'read' | 'summary' | 'cards' | 'ask'

const WORKING: Record<Exclude<Task, 'read'>, MessageDescriptor> = {
  summary: msg`Writing the summary…`,
  cards: msg`Making flashcards…`,
  ask: msg`Writing the answer…`,
}

/** Status line and Stop button while an AI task is running. */
function TaskProgress({
  task,
  progress,
  onStop,
}: {
  task: Task
  progress: { done: number; total: number } | null
  onStop: () => void
}) {
  const { t } = useLingui()
  const statusText = () => {
    if (progress) {
      /** The page being read, from 1, and how many are to be read. */
      const reading = progress.done + 1
      const { total } = progress
      return t`Reading page ${reading} of ${total}…`
    }
    if (task === 'read') return t`Saving the note…`
    return t(WORKING[task])
  }
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <p role="status" className="text-[14px]" data-testid="note-ai-progress">
        {statusText()}
      </p>
      <Button
        type="button"
        variant="secondary"
        className="h-9 px-3 text-[13.5px]"
        onClick={onStop}
        data-testid="note-ai-stop"
      >
        {t`Stop`}
      </Button>
    </div>
  )
}

/**
 * Runs the note's AI tasks one at a time, reading unread pages first and retrying once if the server reports pages
 * without current text. Keeps questions and answers across dialog closes.
 */
function useNoteAiSession({
  noteId,
  pages,
  texts,
  whenSaved,
  onText,
}: {
  noteId: string
  pages: readonly EditorPage[]
  texts: ReadonlyMap<string, KnownText>
  whenSaved: () => Promise<boolean>
  onText: (text: PageText, strokes: readonly Stroke[]) => void
}) {
  const [task, setTask] = useState<Task | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [stop, setStop] = useState<NoteAiStop | null>(null)
  const [done, setDone] = useState(false)
  const [summary, setSummary] = useState<string | null>(null)
  const [cards, setCards] = useState<NoteCardsValue | null>(null)
  const [question, setQuestion] = useState('')
  const [answered, setAnswered] = useState<readonly AnsweredQuestion[]>([])
  const controller = useRef<AbortController | null>(null)
  /** The latest pages and texts, read when each request starts rather than when the button was pressed. */
  const pagesRef = useRef(pages)
  pagesRef.current = pages
  const textsRef = useRef(texts)
  textsRef.current = texts

  const readPages = async (signal: AbortSignal, unread?: ReadonlySet<string>): Promise<NoteAiStop | null> => {
    const saved = await untilStopped(whenSaved(), signal)
    if (saved === 'stopped') return null
    if (!saved.value) return { ok: false, problem: 'unsaved' }
    const sentWith = new Map<string, readonly Stroke[]>()
    return runReads({
      pageIds: pagesToRead(pagesRef.current, textsRef.current, unread),
      signal,
      read: (pageId, aborts) => {
        sentWith.set(pageId, pagesRef.current.find((page) => page.id === pageId)?.strokes ?? [])
        return readPageText(noteId, pageId, aborts)
      },
      onProgress: (readSoFar, total) => setProgress({ done: readSoFar, total }),
      onText: (text) => onText(text, sentWith.get(text.pageId) ?? []),
    })
  }

  /** Asks the question in the box, after the last answers, and empties the box for the next unless it changed since. */
  const answer = async (signal: AbortSignal): Promise<NoteAiStop | null> => {
    const turns = answered.slice(-NOTE_TURNS_MAX).map((turn) => ({ question: turn.question, answer: turn.answer }))
    const asked = { question: question.trim(), turns }
    const askedOf = pagesRef.current
    const result = await askNote(noteId, asked, signal)
    if (!result.ok) return result.problem === 'stopped' ? null : result
    const pageIds = result.value.pages.flatMap((number) => askedOf[number - 1]?.id ?? [])
    setAnswered((before) => [...before, { question: asked.question, answer: result.value.answer, pageIds }])
    setQuestion((now) => (now === question ? '' : now))
    return null
  }

  /** The summary, cards or answer, once every page is read; null when it came, or the reader stopped it. */
  const finish = async (chosen: Exclude<Task, 'read'>, signal: AbortSignal): Promise<NoteAiStop | null> => {
    setProgress(null)
    if (chosen === 'ask') return answer(signal)
    if (chosen === 'summary') {
      const result = await summariseNote(noteId, signal)
      if (result.ok) setSummary(result.value.summary)
      return result.ok || result.problem === 'stopped' ? null : result
    }
    const result = await noteCards(noteId, signal)
    if (result.ok) setCards(result.value)
    return result.ok || result.problem === 'stopped' ? null : result
  }

  /** Clears what the last task left: its problem, its done line, and the summary or cards it made. */
  const clearAnswers = () => {
    setStop(null)
    setDone(false)
    setSummary(null)
    setCards(null)
  }

  /** Runs one task to completion, retrying once if the server reports unread pages. */
  const runTask = async (chosen: Task, signal: AbortSignal): Promise<NoteAiStop | null> => {
    const readStop = await readPages(signal)
    if (readStop || signal.aborted) return readStop
    if (chosen === 'read') {
      setDone(true)
      return null
    }
    const finishStop = await finish(chosen, signal)
    if (finishStop?.problem !== 'unread' || signal.aborted) return finishStop
    /** Pages the server has no current text for, though the editor thought so: read them, then try once more. */
    const retryStop = await readPages(signal, new Set(finishStop.pageIds))
    if (retryStop || signal.aborted) return retryStop
    return finish(chosen, signal)
  }

  const start = async (chosen: Task) => {
    const aborts = new AbortController()
    controller.current = aborts
    setTask(chosen)
    clearAnswers()
    const stopped = await runTask(chosen, aborts.signal)
    if (controller.current !== aborts) return
    controller.current = null
    setTask(null)
    setProgress(null)
    setStop(stopped)
  }

  const abort = () => controller.current?.abort()

  const reset = () => {
    controller.current?.abort()
    controller.current = null
    setTask(null)
    setProgress(null)
  }

  return {
    task,
    progress,
    stop,
    done,
    summary,
    cards,
    question,
    setQuestion,
    answered,
    start,
    abort,
    reset,
    clearAnswers,
  }
}

/**
 * The note's AI button and its dialog, on the note's own page once it is stored. Read the handwriting saves the note
 * first, then reads each inked page without current text, one request at a time, with Stop between them; Summarise, Make
 * flashcards and a question read the pages that need it first. Nothing is sent until the reader presses one of them.
 * Questions and their answers stay while the note is open, through closing the dialog, and are gone after.
 */
export function NoteAi({
  noteId,
  provider,
  pages,
  texts,
  link,
  whenSaved,
  onText,
  onShowPage,
}: {
  noteId: string
  /** Whose model the reader's Ask choice is, which reads the pages. */
  provider: AiProvider
  pages: readonly EditorPage[]
  texts: ReadonlyMap<string, KnownText>
  link: NoteLinkView | null
  /** Saves what is unsaved, answering whether the note is saved, so the server reads what the page shows. */
  whenSaved: () => Promise<boolean>
  /** A page's new text, with the strokes the page had when it was sent. */
  onText: (text: PageText, strokes: readonly Stroke[]) => void
  /** Brings a page an answer came from into view, once the dialog is closed. */
  onShowPage: (pageId: string) => void
}) {
  const { t } = useLingui()
  const titleId = useId()
  const whyId = useId()
  const [open, setOpen] = useState(false)
  const session = useNoteAiSession({ noteId, pages, texts, whenSaved, onText })
  const canMakeCards = link?.place != null
  const busy = session.task !== null

  const close = () => {
    session.reset()
    setOpen(false)
  }

  const show = () => {
    session.clearAnswers()
    setOpen(true)
  }

  const showAnswerPage = (pageId: string) => {
    close()
    onShowPage(pageId)
  }

  return (
    <>
      <button
        type="button"
        aria-label={t`Read with AI`}
        title={t`Read with AI`}
        className="inline-flex size-10 items-center justify-center rounded-full text-muted transition hover:bg-panel hover:text-ink"
        onClick={show}
        data-testid="note-ai"
      >
        <Sparkles className="size-[18px]" aria-hidden />
      </button>
      <Modal open={open} labelledBy={titleId} onClose={close}>
        <DialogTitle id={titleId}>{t`Read with AI`}</DialogTitle>
        <p className="mt-2 text-[14px] leading-relaxed text-muted" data-testid="note-ai-sent">
          {t(SENT_TEXT[provider])}
        </p>
        <div className="mt-4 flex flex-col items-start gap-2">
          <Button type="button" onClick={() => void session.start('read')} disabled={busy} data-testid="note-ai-read">
            {t`Read the handwriting`}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void session.start('summary')}
            disabled={busy}
            data-testid="note-ai-summary"
          >
            {t`Summarise`}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void session.start('cards')}
            disabled={busy || !canMakeCards}
            aria-describedby={canMakeCards ? undefined : whyId}
            data-testid="note-ai-cards"
          >
            {t`Make flashcards`}
          </Button>
          {!canMakeCards && (
            <p id={whyId} className="text-[13.5px] text-muted" data-testid="note-ai-cards-why">
              {t(NO_BOOK)}
            </p>
          )}
        </div>
        <AskForm
          question={session.question}
          busy={busy}
          answers={session.answered.length}
          onQuestion={session.setQuestion}
          onAsk={() => void session.start('ask')}
        />
        {session.task && <TaskProgress task={session.task} progress={session.progress} onStop={session.abort} />}
        {session.done && (
          <p role="status" className="mt-4 text-[14px]" data-testid="note-ai-done">
            <Trans>Every page with handwriting has its text, under the page.</Trans>
          </p>
        )}
        {session.stop && (
          <Notice kind="error" data-testid="note-ai-problem">
            <NoteAiProblemText stop={session.stop} provider={provider} />
          </Notice>
        )}
        {session.summary !== null && <NoteSummary summary={session.summary} />}
        {session.cards && <NoteCards value={session.cards} />}
        <Answers answered={session.answered} pages={pages} onShowPage={showAnswerPage} />
        <div className="mt-6">
          <Button type="button" variant="secondary" onClick={close} data-testid="note-ai-close">
            {t`Close`}
          </Button>
        </div>
      </Modal>
    </>
  )
}
