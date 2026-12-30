import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Pencil, RefreshCw } from 'lucide-react'
import { type ReactNode, type Ref, useEffect, useEffectEvent, useRef, useState } from 'react'
import { Button, Notice } from '~/client/features/account/ui'
import { focusIsFree } from '~/client/features/highlights/NoteEditor'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { type AiProvider, aiModelName, isAiModel } from '~/shared/lib/ai-models'
import type { PageText } from '~/shared/notes/ai-contract'
import type { EditorNote } from '~/shared/notes/contract'
import type { Stroke } from '~/shared/notes/format'
import { CopyButton } from './CopyButton'
import type { EditorPage } from './history'
import { NoteAiProblemText, type NoteAiStop } from './NoteAi'
import { isCurrentText, type KnownText, untilStopped } from './note-ai-loop'
import { correctPageText, dropOwnText, type NoteAiResult, readPageText } from './notes-ai-client'
import { PageTextEditor } from './PageTextEditor'

/** A page's text as the reader is typing it. */
interface TextDraft {
  /** The page's text when the reader began, or null for none: once the page has another, it shows above the draft. */
  from: string | null
  typed: string
}

/** Why a page's text wasn't read, or wasn't `saved`, which says its problems in words of its own. */
interface TextStop {
  stop: NoteAiStop
  saving: boolean
}

/**
 * How far a save of a page's text is: `waiting` for the note's own changes to be saved, when Cancel still stops it, or
 * `sent`, when the server may have kept it already, so only its answer says how it ended.
 */
type SavePhase = 'waiting' | 'sent'

/** `map` with `key` set to `value`, or without it for null. */
function withEntry<V>(map: ReadonlyMap<string, V>, key: string, value: V | null): ReadonlyMap<string, V> {
  const next = new Map(map)
  if (value === null) next.delete(key)
  else next.set(key, value)
  return next
}

/** Builds the initial map of known page texts paired with each page's opening strokes. */
function initialKnownTexts(note: EditorNote | null): ReadonlyMap<string, KnownText> {
  return new Map(
    (note?.texts ?? []).map((text) => [
      text.pageId,
      /** The opening pages share the note's stroke lists, so this is the very list the page opens with. */
      { text, strokes: note?.pages.find((entry) => entry.id === text.pageId)?.page.strokes ?? [] },
    ]),
  )
}

interface TextChangeContext {
  pageId: string
  match: readonly Stroke[] | null
  signal: AbortSignal
  whenSaved: () => Promise<boolean>
  strokesOf: (pageId: string) => readonly Stroke[]
  latestRevision: () => number
  onSent: () => void
  onKnownText: (entry: KnownText | null) => void
  request: (revision: number) => Promise<NoteAiResult<PageText | null>>
}

/**
 * Sends one change of a page's own text, once the note is saved, and keeps the text it leaves: that text, or why it
 * didn't go through, or null when it was cancelled first. A conflict with a save of this editor's own, for ink drawn
 * on another page meanwhile, is sent again on the newer revision. Ink drawn on this one stops a correction, whose
 * reader said it matched the strokes in `match` and never the new ones; null when the change says nothing of the ink.
 */
async function sendTextChange(
  context: TextChangeContext,
): Promise<{ text: PageText | null } | { stop: NoteAiStop } | null> {
  const { pageId, match, signal, whenSaved, strokesOf, latestRevision, onSent, onKnownText, request } = context
  const saved = await untilStopped(whenSaved(), signal)
  if (saved === 'stopped') return null
  if (!saved.value) return { stop: { ok: false, problem: 'unsaved' } }
  const strokes = strokesOf(pageId)
  if (match && strokes !== match) return { stop: { ok: false, problem: 'redrawn' } }
  const revision = latestRevision()
  onSent()
  const result = await request(revision)
  if (result.ok) {
    onKnownText(result.value && { text: result.value, strokes })
    return { text: result.value }
  }
  if (result.problem === 'conflict') {
    const savedSince = await whenSaved()
    if (savedSince && latestRevision() !== revision) return sendTextChange(context)
  }
  if (result.problem === 'changed') onKnownText(result.text && { text: result.text, strokes })
  return { stop: result }
}

/**
 * The text the editor knows for each page: what the note opened with, then each page read or corrected since, and what
 * the reader is typing. What they type is kept here, not in the box, so hiding a page's text or undoing the page's
 * deletion loses none of it.
 */
export function usePageTexts({
  note,
  noteId,
  pages,
  latestPages,
  latestRevision,
  whenSaved,
}: {
  note: EditorNote | null
  noteId: string | null
  /** The pages the editor shows: a page's text goes when its page leaves the note, as the server deletes it. */
  pages: readonly EditorPage[]
  /** The editor's latest pages, read when a page is sent. */
  latestPages: () => readonly EditorPage[]
  /** The note's revision as the editor last saved it. */
  latestRevision: () => number
  whenSaved: () => Promise<boolean>
}) {
  const [texts, setTexts] = useState<ReadonlyMap<string, KnownText>>(() => initialKnownTexts(note))
  const [rereading, setRereading] = useState<string | null>(null)
  const [stops, setStops] = useState<ReadonlyMap<string, TextStop>>(new Map())
  const [drafts, setDrafts] = useState<ReadonlyMap<string, TextDraft>>(new Map())
  const [saving, setSaving] = useState<ReadonlyMap<string, SavePhase>>(new Map())
  /** What the last save of each page's text came to, said in a status line until the text is opened again. */
  const [said, setSaid] = useState<ReadonlyMap<string, MessageDescriptor>>(new Map())
  const running = useRef(false)
  /** The saves under way, by page, each aborted by Cancel while it waits. */
  const saves = useRef(new Map<string, AbortController>())

  /**
   * Deleting a page deletes its text on the server, so the editor forgets it too. Undo brings the page back without
   * it, and the next read asks the server again, which answers any text it still has without a call. What the reader
   * typed no read can bring back, so it waits in the box, to be saved again.
   */
  const forgetGone = useEffectEvent(() => {
    const currentIds = new Set(pages.map((page) => page.id))
    const gone = [...texts.values()].filter(({ text }) => !currentIds.has(text.pageId))
    if (gone.length === 0) return
    setTexts(new Map([...texts].filter(([pageId]) => currentIds.has(pageId))))
    const rescued = gone.filter(({ text }) => text.own && !drafts.has(text.pageId))
    if (rescued.length === 0) return
    setDrafts((known) => {
      const next = new Map(known)
      for (const { text } of rescued) {
        if (text.own && !next.has(text.pageId)) next.set(text.pageId, { from: null, typed: text.own.text })
      }
      return next
    })
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: run when a page leaves the note
  useEffect(() => forgetGone(), [pages])

  const keep = (text: PageText, strokes: readonly Stroke[]) =>
    setTexts((known) => withEntry(known, text.pageId, { text, strokes }))

  const setStop = (pageId: string, stop: TextStop | null) => setStops((known) => withEntry(known, pageId, stop))
  /** Clears what the page's last read or save came to, as another begins. */
  const clearOutcome = (pageId: string) => {
    setStop(pageId, null)
    setSaid((known) => withEntry(known, pageId, null))
  }
  const setDraft = (pageId: string, draft: TextDraft | null) => setDrafts((known) => withEntry(known, pageId, draft))

  const strokesOf = (pageId: string) => latestPages().find((page) => page.id === pageId)?.strokes ?? []

  /** Reads one page again, once the note is saved, so the server reads what the page shows. */
  const readAgain = async (pageId: string) => {
    if (noteId === null || running.current) return
    running.current = true
    setRereading(pageId)
    clearOutcome(pageId)
    try {
      if (!(await whenSaved())) {
        setStop(pageId, { stop: { ok: false, problem: 'unsaved' }, saving: false })
        return
      }
      const strokes = strokesOf(pageId)
      const result = await readPageText(noteId, pageId, new AbortController().signal)
      if (result.ok) keep(result.value, strokes)
      else setStop(pageId, { stop: result, saving: false })
    } finally {
      running.current = false
      setRereading(null)
    }
  }

  /** Sends a change of a page's own text unless one is under way, and says what came of it. */
  const change = async (
    pageId: string,
    match: readonly Stroke[] | null,
    request: (id: string, revision: number, signal: AbortSignal) => Promise<NoteAiResult<PageText | null>>,
  ) => {
    if (noteId === null || saves.current.has(pageId)) return
    const aborts = new AbortController()
    saves.current.set(pageId, aborts)
    setSaving((known) => withEntry(known, pageId, 'waiting'))
    clearOutcome(pageId)
    const end = await sendTextChange({
      pageId,
      match,
      signal: aborts.signal,
      whenSaved,
      strokesOf,
      latestRevision,
      onSent: () => setSaving((known) => withEntry(known, pageId, 'sent')),
      onKnownText: (entry) => setTexts((known) => withEntry(known, pageId, entry)),
      request: (revision) => request(noteId, revision, aborts.signal),
    })
    if (saves.current.get(pageId) === aborts) {
      saves.current.delete(pageId)
      setSaving((known) => withEntry(known, pageId, null))
    }
    if (!end) return
    if ('stop' in end) setStop(pageId, { stop: end.stop, saving: true })
    else {
      setDraft(pageId, null)
      setSaid((known) => withEntry(known, pageId, end.text ? msg`Text saved` : msg`Text removed`))
    }
  }

  /** Saves `text` as the reader's, over the text the page shows now. */
  const correct = (pageId: string, text: string) => {
    const basedOn = texts.get(pageId)?.text.text ?? null
    return change(pageId, strokesOf(pageId), (id, revision, signal) =>
      correctPageText(id, { pageId, text, basedOn, revision }, signal),
    )
  }

  return {
    texts,
    keep,
    readAgain,
    rereading,
    stops,
    drafts,
    saving,
    said,
    /** Whether what the reader typed for a page of the note isn't saved. */
    unsaved: () =>
      [...drafts].some(([id, { from, typed }]) => typed !== (from ?? '') && pages.some((p) => p.id === id)),
    edit: (pageId: string) => {
      const from = texts.get(pageId)?.text.text ?? null
      clearOutcome(pageId)
      setDraft(pageId, { from, typed: from ?? '' })
    },
    type: (pageId: string, typed: string) =>
      setDrafts((known) => withEntry(known, pageId, { from: known.get(pageId)?.from ?? null, typed })),
    /** Drops what was typed, and a save of it that isn't sent yet. */
    cancel: (pageId: string) => {
      saves.current.get(pageId)?.abort()
      saves.current.delete(pageId)
      setSaving((known) => withEntry(known, pageId, null))
      setStop(pageId, null)
      setDraft(pageId, null)
    },
    save: (pageId: string) => void correct(pageId, drafts.get(pageId)?.typed ?? ''),
    /** Takes the reader's own text up again, over the one read since. */
    takeOwn: (pageId: string) => {
      const own = texts.get(pageId)?.text.own
      if (own) void correct(pageId, own.text)
    },
    /** Keeps the text read since, and drops the reader's own. */
    dropOwn: (pageId: string) => void change(pageId, null, (id, _revision, signal) => dropOwnText(id, pageId, signal)),
  }
}

/** Whether the text in use is the reader's own, rather than one a model read. */
const isOwn = (text: PageText): text is PageText & { own: NonNullable<PageText['own']> } => text.own?.text === text.text

const modelName = (model: string) => (isAiModel(model) ? aiModelName(model) : model)

/** A text's day, written for `locale`. */
const dayOf = (at: string, locale: string) =>
  new Date(at).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' })

/** What a text that couldn't be saved says where the words for a read don't fit: no model was asked. */
export const SAVING_TEXT: Partial<Record<NoteAiStop['problem'], MessageDescriptor>> = {
  unsaved: msg`This note couldn’t be saved, so the text wasn’t either. Copy the text, then reload the note and try again.`,
  empty: msg`There’s no handwriting on this page, so it can’t keep a text.`,
  invalid: msg`The text couldn’t be saved. Copy it, then reload the note and try again.`,
  failed: msg`The text couldn’t be saved. Try again.`,
  signed_out: msg`You were signed out, so the text wasn’t saved. Sign in again in another tab, then try again.`,
}

/** The text in use and what can be done with it: how it came to be, Copy and Edit. */
function ShownText({
  text,
  stale,
  children,
}: {
  text: PageText
  stale: boolean
  /** Edit. */
  children: ReactNode
}) {
  const { i18n } = useLingui()
  const locale = intlLocale(i18n.locale)
  const mine = isOwn(text)
  const at = mine ? text.own.at : text.readAt
  const day = <time dateTime={at}>{dayOf(at, locale)}</time>
  const model = modelName(text.model ?? '')
  return (
    <>
      <p
        className={`text-[15px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] ${stale ? 'text-muted' : ''}`}
        data-testid="note-page-text-body"
      >
        {text.text}
      </p>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-muted" data-testid="note-page-text-by">
          {mine ? (
            <Trans>Corrected by you on {day}</Trans>
          ) : (
            <Trans>
              Read by {model} on {day}
            </Trans>
          )}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {children}
          <CopyButton text={text.text} testId="note-page-text-copy" statusTestId="note-page-text-copied" />
        </div>
      </div>
    </>
  )
}

const SMALL = 'h-9 px-3 text-[13.5px]'

/** Button that opens the page's text editor, as Edit or Type its text. */
function EditTextButton({
  label,
  name,
  testId,
  disabled,
  onClick,
  ref,
}: {
  label: string
  name: string
  testId: string
  disabled: boolean
  onClick: () => void
  ref?: Ref<HTMLButtonElement>
}) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={name}
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line px-3.5 text-[13px] font-medium transition hover:border-accent/60 disabled:opacity-50"
      data-testid={testId}
    >
      <Pencil className="size-3.5" aria-hidden />
      {label}
    </button>
  )
}

/** Notice that the page's ink changed after its text was read or corrected, with Read again. */
function StaleTextBanner({
  corrected,
  reading,
  disabled,
  onReadAgain,
}: {
  corrected: boolean
  reading: boolean
  disabled: boolean
  onReadAgain: () => void
}) {
  const { t } = useLingui()
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2" data-testid="note-page-text-stale">
      <p className="text-[13.5px] font-medium">
        {corrected ? (
          <Trans>This page changed after you corrected its text.</Trans>
        ) : (
          <Trans>This page changed after it was read.</Trans>
        )}
      </p>
      <Button
        type="button"
        variant="secondary"
        className={SMALL}
        onClick={onReadAgain}
        disabled={disabled}
        aria-busy={reading || undefined}
        data-testid="note-page-text-read-again"
      >
        <RefreshCw className="size-4" aria-hidden />
        {reading ? t`Reading…` : t`Read again`}
      </Button>
    </div>
  )
}

/** Error notice when reading or saving a page's text stopped, offering Reload on conflict. */
function TextProblemNotice({
  stopped,
  provider,
  onReload,
}: {
  stopped: TextStop
  provider: AiProvider
  onReload: () => void
}) {
  const { t } = useLingui()
  const savingText = stopped.saving ? SAVING_TEXT[stopped.stop.problem] : undefined
  return (
    <Notice kind="error" data-testid="note-page-text-problem">
      {savingText ? t(savingText) : <NoteAiProblemText stop={stopped.stop} provider={provider} />}
      {stopped.stop.problem === 'conflict' && (
        <>
          {' '}
          <Button
            type="button"
            variant="secondary"
            className="mt-2 h-10"
            onClick={onReload}
            data-testid="note-page-text-reload"
          >
            {t`Reload the note`}
          </Button>
        </>
      )}
    </Notice>
  )
}

/** Lets the reader keep a fresh AI read or restore their earlier corrected text. */
function OwnTextChoice({
  ownText,
  saving,
  onUseOwn,
  onDropOwn,
}: {
  ownText: string
  saving: boolean
  onUseOwn: () => void
  onDropOwn: () => void
}) {
  const { t } = useLingui()
  return (
    <div className="mb-3 border-b border-line pb-3" data-testid="note-page-text-own">
      <p className="text-[13.5px] font-medium">
        <Trans>Read again after the page changed, starting from your text.</Trans>
      </p>
      <details className="mt-1.5">
        <summary className="cursor-pointer text-[13.5px] text-muted">{t`Your text`}</summary>
        <p
          className="mt-1.5 text-[15px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]"
          data-testid="note-page-text-own-body"
        >
          {ownText}
        </p>
      </details>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          className={SMALL}
          onClick={onUseOwn}
          aria-busy={saving || undefined}
          data-testid="note-page-text-use-own"
        >
          {t`Use my text`}
        </Button>
        <Button
          type="button"
          variant="secondary"
          className={SMALL}
          onClick={onDropOwn}
          aria-busy={saving || undefined}
          data-testid="note-page-text-drop-own"
        >
          {t`Keep the new text`}
        </Button>
      </div>
    </div>
  )
}

/** Alert above the editor when the page's text changed or was removed elsewhere while typing. */
function NewerTextBanner({ text }: { text: PageText | null }) {
  return (
    <div className="mb-3 border-b border-line pb-3" data-testid="note-page-text-newer">
      <p role="alert" className="text-[13.5px] font-medium">
        {text ? (
          <Trans>This page’s text changed after you began. Saving replaces it with yours:</Trans>
        ) : (
          <Trans>This page’s text was removed after you began. Saving keeps yours.</Trans>
        )}
      </p>
      {text && (
        <p className="mt-1.5 max-h-[40vh] overflow-y-auto text-[15px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
          {text.text}
        </p>
      )}
    </div>
  )
}

/** Derived view state for one page's text panel. */
interface PageTextView {
  text: PageText | null
  draft: TextDraft | undefined
  stopped: TextStop | undefined
  said: MessageDescriptor | undefined
  stale: boolean
  reading: boolean
  saving: boolean
  canCancel: boolean
  /** The reader's own text while another is in use: a read replaced it, and they haven't chosen yet. */
  own: NonNullable<PageText['own']> | null
  newer: boolean
}

/** Derives all display state for one page from the note's page-text hook state. */
function derivePageTextView(page: EditorPage, texts: ReturnType<typeof usePageTexts>): PageTextView {
  const known = texts.texts.get(page.id)
  const text = known?.text ?? null
  const draft = texts.drafts.get(page.id)
  const stopped = texts.stops.get(page.id)
  const said = texts.said.get(page.id)
  const stale = known !== undefined && !isCurrentText(known, page.strokes)
  const reading = texts.rereading === page.id
  const phase = texts.saving.get(page.id)
  const saving = phase !== undefined
  const own = text && !isOwn(text) ? text.own : null
  const newer = draft !== undefined && (text?.text ?? null) !== draft.from
  return { text, draft, stopped, said, stale, reading, saving, canCancel: phase !== 'sent', own, newer }
}

function PageTextSection({
  number,
  pageId,
  view,
  autoFocus,
  provider,
  editButton,
  texts,
  onReload,
  onEdit,
}: {
  number: number
  pageId: string
  view: PageTextView
  autoFocus: boolean
  provider: AiProvider
  editButton: Ref<HTMLButtonElement>
  texts: ReturnType<typeof usePageTexts>
  onReload: () => void
  onEdit: () => void
}) {
  const { t } = useLingui()
  const { text, draft, stopped, stale, reading, saving, canCancel, own, newer } = view
  return (
    <section
      aria-label={t`Text of page ${number}`}
      className="rounded-xl border border-line bg-surface px-4 py-3"
      data-testid="note-page-text"
    >
      {stale && !draft && (
        <StaleTextBanner
          corrected={Boolean(text && isOwn(text))}
          reading={reading}
          disabled={reading || saving}
          onReadAgain={() => void texts.readAgain(pageId)}
        />
      )}
      {stopped && !(newer && stopped.stop.problem === 'changed') && (
        <TextProblemNotice stopped={stopped} provider={provider} onReload={onReload} />
      )}
      {own && !draft && (
        <OwnTextChoice
          ownText={own.text}
          saving={saving}
          onUseOwn={() => texts.takeOwn(pageId)}
          onDropOwn={() => texts.dropOwn(pageId)}
        />
      )}
      {draft ? (
        <>
          {newer && <NewerTextBanner text={text} />}
          <PageTextEditor
            number={number}
            typed={draft.typed}
            had={text !== null}
            stale={stale}
            saving={saving}
            canCancel={canCancel}
            autoFocus={autoFocus}
            onType={(typed) => texts.type(pageId, typed)}
            onSave={() => texts.save(pageId)}
            onCancel={() => texts.cancel(pageId)}
          />
        </>
      ) : (
        text && (
          <ShownText text={text} stale={stale}>
            <EditTextButton
              ref={editButton}
              label={t`Edit`}
              name={t`Edit the text of page ${number}`}
              testId="note-page-text-edit"
              disabled={saving}
              onClick={onEdit}
            />
          </ShownText>
        )
      )}
    </section>
  )
}

/**
 * A page's text, under the page: as read or typed, with its line breaks, then who read or corrected it and when, Edit
 * and Copy. Once the page has changed since, it says so and offers to read it again; after such a read of a page the
 * reader corrected, it offers their text back until they choose. An inked page with no text offers to type one, with
 * no AI. While the reader types, a text saved from elsewhere shows above theirs, and Save replaces that one.
 */
export function PageTextPanel({
  number,
  page,
  texts,
  provider,
  onReload,
}: {
  number: number
  page: EditorPage
  texts: ReturnType<typeof usePageTexts>
  provider: AiProvider
  /** Opens the note afresh, offered when it was changed elsewhere. */
  onReload: () => void
}) {
  const { t } = useLingui()
  const view = derivePageTextView(page, texts)

  const root = useRef<HTMLDivElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  /** Whether the box was opened here, by a press: shown again after its text was hidden, it leaves focus alone. */
  const opened = useRef(false)
  const choosing = view.draft !== undefined || view.own !== null
  const wasChoosing = useRef(choosing)
  /**
   * The box's buttons, or those that choose a text, go once pressed: a keyboard goes on from Edit, or from the page
   * when that has gone too, with the text of a page that has no ink.
   */
  useEffect(() => {
    if (wasChoosing.current && !choosing && focusIsFree(root.current)) {
      const next = editButton.current ?? root.current?.closest<HTMLElement>('[data-page-id]')
      next?.focus({ preventScroll: true })
    }
    wasChoosing.current = choosing
  }, [choosing])

  const openEditor = () => {
    opened.current = true
    texts.edit(page.id)
  }

  return (
    <div ref={root} className="mx-auto mt-3 max-w-[900px]">
      {view.text || view.draft ? (
        <PageTextSection
          number={number}
          pageId={page.id}
          view={view}
          autoFocus={opened.current}
          provider={provider}
          editButton={editButton}
          texts={texts}
          onReload={onReload}
          onEdit={openEditor}
        />
      ) : (
        page.strokes.length > 0 && (
          <EditTextButton
            ref={editButton}
            label={t`Type its text`}
            name={t`Type its text: page ${number}`}
            testId="note-page-text-type"
            disabled={view.saving}
            onClick={openEditor}
          />
        )
      )}
      <p role="status" className="mt-1.5 text-[13.5px] text-muted empty:mt-0" data-testid="note-page-text-status">
        {view.said && t(view.said)}
      </p>
    </div>
  )
}
