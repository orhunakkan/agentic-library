import { Link } from '@tanstack/react-router'
import { Sparkles } from 'lucide-react'
import { type ReactNode, useId, useRef, useState } from 'react'
import { Button, Notice } from '~/client/features/account/ui'
import { DialogTitle, Modal } from '~/client/features/admin/ConfirmDialog'
import { problemText } from '~/client/features/ask/ask-problems'
import { isSaved, SaveCardButton, useCardSaves } from '~/client/features/ask/SaveCardButton'
import { timeOfDay } from '~/client/lib/format'
import type { AiProvider } from '~/shared/lib/ai-models'
import { isOneOf } from '~/shared/lib/json-shape'
import type { PageText } from '~/shared/notes/ai-contract'
import type { NoteLinkView } from '~/shared/notes/contract'
import type { Stroke } from '~/shared/notes/format'
import type { EditorPage } from './history'
import { type KnownText, pagesToRead, runReads, untilStopped } from './note-ai-loop'
import { type NoteAiFailure, type NoteCardsValue, noteCards, readPageText, summariseNote } from './notes-ai-client'

/** Why the dialog stopped: a refusal, or a note whose changes couldn't be saved before its pages were read. */
export type NoteAiStop = NoteAiFailure | { ok: false; problem: 'unsaved' }

const NO_BOOK = 'Flashcards belong to a book. This works for notes started from a book’s page or a highlight.'

/** The problems Ask has words for, said as Ask says them for the reader's provider. */
const ASK_PROBLEMS = ['key_rejected', 'billing', 'busy', 'bad_format', 'unreachable', 'failed', 'invalid'] as const

type NoteOwnProblem = Exclude<NoteAiStop['problem'], (typeof ASK_PROBLEMS)[number] | 'no_key' | 'rate'>

/** What the note's own problems say. A stopped request is never shown, but reads as a failure if it is. */
const NOTE_TEXT: Record<NoteOwnProblem, string> = {
  unsaved: 'This note couldn’t be saved, so its pages can’t be read yet. Reload the note and try again.',
  no_vision: 'Your model didn’t read the page. If you use your own endpoint, choose a model that reads images.',
  unread: 'A page changed while it was being read. Try again.',
  empty: 'There’s no handwriting on this note to read yet.',
  no_book: NO_BOOK,
  not_found: 'This note or page isn’t there any more. It may have been changed on another device.',
  signed_out: 'Sign in again to use AI on your notes.',
  offline: 'Folio couldn’t be reached. Check your connection and try again.',
  too_long: 'This note is more than your model can read at once.',
  stopped: 'Couldn’t get an answer. Try again.',
}

/** What a stop says, with a link to API keys for a reader with no key or endpoint. */
export function NoteAiProblemText({ stop, provider }: { stop: NoteAiStop; provider: AiProvider }): ReactNode {
  if (stop.problem === 'no_key')
    return (
      <>
        AI needs your own key or endpoint.{' '}
        <Link to="/account/api-keys" className="font-medium underline underline-offset-2">
          Add a key or endpoint
        </Link>
      </>
    )
  if (stop.problem === 'rate')
    return `You’ve used AI on notes a lot this hour. Try again at ${timeOfDay(stop.retryAt)}.`
  if (isOneOf(stop.problem, ASK_PROBLEMS)) return problemText(stop.problem, provider)
  return NOTE_TEXT[stop.problem]
}

/** Who a page's image goes to, as the dialog says it. */
const RECIPIENT: Record<AiProvider, string> = {
  anthropic: 'Anthropic on your key',
  openai: 'OpenAI on your key',
  compatible: 'your own endpoint',
}

/** Copies text, saying in a status line whether it worked. */
export function CopyButton({ text, testId, statusTestId }: { text: string; testId: string; statusTestId: string }) {
  const [said, setSaid] = useState('')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setSaid('Copied')
    } catch {
      setSaid('Couldn’t copy. Select the text and copy it instead.')
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => void copy()}
        className="inline-flex h-9 items-center rounded-full border border-line px-3.5 text-[13.5px] font-medium transition hover:border-accent/60"
        data-testid={testId}
      >
        Copy
      </button>
      <p role="status" className="text-[13px] text-muted" data-testid={statusTestId}>
        {said}
      </p>
    </div>
  )
}

/** The cards a note's text gave, each saved to the note's book at its place, one at a time or all together. */
function NoteCards({ value }: { value: NoteCardsValue }) {
  const saves = useCardSaves(value.cards.length)
  const [savingAll, setSavingAll] = useState(false)
  const request = (card: { front: string; back: string }) => ({
    book: value.book.slug,
    front: card.front,
    back: card.back,
    position: value.position,
    origin: 'note' as const,
  })
  const saveAll = async () => {
    setSavingAll(true)
    for (const [i, card] of value.cards.entries()) await saves.save(i, request(card))
    setSavingAll(false)
  }
  const saved = saves.states.filter(isSaved).length
  return (
    <section className="mt-5" aria-label="Flashcards">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13.5px] text-muted">For {value.book.title}</p>
        {saved === value.cards.length ? (
          <p className="text-[13.5px]" role="status" data-testid="cards-saved">
            Saved {saved}
          </p>
        ) : (
          <button
            type="button"
            onClick={() => void saveAll()}
            disabled={savingAll}
            data-testid="cards-save-all"
            className="inline-flex h-9 items-center rounded-full border border-line px-3.5 text-[13px] font-medium transition hover:border-accent/60 disabled:opacity-50"
          >
            {savingAll ? 'Saving…' : 'Save all'}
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
              label="Save"
              onSave={() => void saves.save(i, request(card))}
            />
          </li>
        ))}
      </ul>
    </section>
  )
}

type Task = 'read' | 'summary' | 'cards'

const WORKING: Record<Exclude<Task, 'read'>, string> = {
  summary: 'Writing the summary…',
  cards: 'Making flashcards…',
}

/**
 * The note's AI button and its dialog, on the note's own page once it is stored. Read the handwriting saves the note
 * first, then reads each inked page without current text, one request at a time, with Stop between them; Summarise and
 * Make flashcards read the pages that need it first. Nothing is sent until the reader presses one of them.
 */
export function NoteAi({
  noteId,
  provider,
  pages,
  texts,
  link,
  whenSaved,
  onText,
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
}) {
  const titleId = useId()
  const whyId = useId()
  const [open, setOpen] = useState(false)
  const [task, setTask] = useState<Task | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [stop, setStop] = useState<NoteAiStop | null>(null)
  const [done, setDone] = useState(false)
  const [summary, setSummary] = useState<string | null>(null)
  const [cards, setCards] = useState<NoteCardsValue | null>(null)
  const controller = useRef<AbortController | null>(null)
  /** The latest pages and texts, read when each request starts rather than when the button was pressed. */
  const pagesRef = useRef(pages)
  pagesRef.current = pages
  const textsRef = useRef(texts)
  textsRef.current = texts
  const canMakeCards = link?.place != null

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

  /** The summary or cards, once every page is read; null when they came, or the reader stopped them. */
  const finish = async (chosen: Exclude<Task, 'read'>, signal: AbortSignal): Promise<NoteAiStop | null> => {
    setProgress(null)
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

  const start = async (chosen: Task) => {
    const aborts = new AbortController()
    controller.current = aborts
    setTask(chosen)
    clearAnswers()
    let stopped = await readPages(aborts.signal)
    if (!stopped && !aborts.signal.aborted) {
      if (chosen === 'read') setDone(true)
      else stopped = await finish(chosen, aborts.signal)
    }
    /** Pages the server has no current text for, though the editor thought so: read them, then try once more. */
    if (stopped?.problem === 'unread' && !aborts.signal.aborted && chosen !== 'read') {
      stopped = await readPages(aborts.signal, new Set(stopped.pageIds))
      if (!stopped && !aborts.signal.aborted) stopped = await finish(chosen, aborts.signal)
    }
    if (controller.current !== aborts) return
    controller.current = null
    setTask(null)
    setProgress(null)
    setStop(stopped)
  }

  const close = () => {
    controller.current?.abort()
    controller.current = null
    setTask(null)
    setProgress(null)
    setOpen(false)
  }

  const show = () => {
    clearAnswers()
    setOpen(true)
  }

  const busy = task !== null
  return (
    <>
      <button
        type="button"
        aria-label="Read with AI"
        title="Read with AI"
        className="inline-flex size-10 items-center justify-center rounded-full text-muted transition hover:bg-panel hover:text-ink"
        onClick={show}
        data-testid="note-ai"
      >
        <Sparkles className="size-[18px]" aria-hidden />
      </button>
      <Modal open={open} labelledBy={titleId} onClose={close}>
        <DialogTitle id={titleId}>Read with AI</DialogTitle>
        <p className="mt-2 text-[14px] leading-relaxed text-muted" data-testid="note-ai-sent">
          Folio draws each page as an image and sends it to {RECIPIENT[provider]}. The text that comes back is kept with
          the note.
        </p>
        <div className="mt-4 flex flex-col items-start gap-2">
          <Button type="button" onClick={() => void start('read')} disabled={busy} data-testid="note-ai-read">
            Read the handwriting
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void start('summary')}
            disabled={busy}
            data-testid="note-ai-summary"
          >
            Summarise
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void start('cards')}
            disabled={busy || !canMakeCards}
            aria-describedby={canMakeCards ? undefined : whyId}
            data-testid="note-ai-cards"
          >
            Make flashcards
          </Button>
          {!canMakeCards && (
            <p id={whyId} className="text-[13.5px] text-muted" data-testid="note-ai-cards-why">
              {NO_BOOK}
            </p>
          )}
        </div>
        {busy && (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <p role="status" className="text-[14px]" data-testid="note-ai-progress">
              {progress
                ? `Reading page ${progress.done + 1} of ${progress.total}…`
                : task === 'read'
                  ? 'Saving the note…'
                  : WORKING[task]}
            </p>
            <Button
              type="button"
              variant="secondary"
              className="h-9 px-3 text-[13.5px]"
              onClick={() => controller.current?.abort()}
              data-testid="note-ai-stop"
            >
              Stop
            </Button>
          </div>
        )}
        {done && (
          <p role="status" className="mt-4 text-[14px]" data-testid="note-ai-done">
            Every page with handwriting has its text, under the page.
          </p>
        )}
        {stop && (
          <Notice kind="error" data-testid="note-ai-problem">
            <NoteAiProblemText stop={stop} provider={provider} />
          </Notice>
        )}
        {summary !== null && (
          <section className="mt-5" aria-label="Summary">
            <p
              className="max-h-[45vh] overflow-y-auto text-[14.5px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]"
              data-testid="note-ai-summary-text"
            >
              {summary}
            </p>
            <div className="mt-2">
              <CopyButton text={summary} testId="note-ai-copy" statusTestId="note-ai-copied" />
            </div>
          </section>
        )}
        {cards && <NoteCards value={cards} />}
        <div className="mt-6">
          <Button type="button" variant="secondary" onClick={close} data-testid="note-ai-close">
            Close
          </Button>
        </div>
      </Modal>
    </>
  )
}
