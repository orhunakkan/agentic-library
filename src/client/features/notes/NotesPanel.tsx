import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { PenLine, Plus } from 'lucide-react'
import { type MouseEvent, type ReactNode, type Ref, useEffect, useId, useRef, useState } from 'react'
import { AppLink, isPlainClick } from '~/client/components/AppLink'
import { SWATCH } from '~/client/features/highlights/HighlightPopover'
import { cn } from '~/client/lib/cn'
import { pageLabelText } from '~/client/lib/page-label'
import type { HighlightColor } from '~/shared/highlights/colors'
import { intlLocale } from '~/shared/i18n/intl-locale'
import type { NoteLinkRequest, NoteLinkView } from '~/shared/notes/contract'
import { resolvePageColor } from '~/shared/notes/palette'
import { ATTACH_FAILED, AttachNote } from './AttachNote'
import { linkOfSearch, type NewNoteSearch } from './link-search'
import { NoteThumbnail } from './NoteCard'
import { noteName } from './note-dates'
import type { SplitNoteLinks } from './note-links'
import { attachNote } from './notes-client'
import { AttachButton, ClosePanelButton } from './PanelHeader'
import { PanelNote } from './PanelNote'
import type { NoteToOpen } from './use-open-note'
import { useSiteDark } from './use-site-dark'

/** The notes the panel lists: loading, ready, or not loaded, which a retry loads again. */
export interface PanelNotes {
  state: 'loading' | 'ready' | 'failed'
  split: SplitNoteLinks
  reload: () => void
}

/**
 * What the panel shows: the list, the reader's notes to attach one to `link`, or one note, a session apart from any
 * opened before, so it opens afresh.
 */
export type PanelView =
  | { kind: 'list' }
  | { kind: 'attach'; link: NoteLinkRequest }
  | (NoteToOpen & { session: number })

const LIST: PanelView = { kind: 'list' }

/** Counts the notes opened in a panel, so each opens as its own session. */
let sessions = 0

/** The panel's view of one note, opened afresh. */
export const panelViewOf = (view: NoteToOpen): PanelView => ({ ...view, session: ++sessions })

const ROW =
  'flex min-h-11 items-center gap-3 rounded-lg px-2 py-1.5 transition hover:bg-r-line/40 eink:hover:bg-transparent'

/**
 * A note's name, its title or the day it was made, and for a note on a highlight the first line of the passage, marked
 * in the highlight's colour while the highlight is there.
 */
function NoteLabel({
  link,
  highlightColor,
}: {
  link: NoteLinkView
  highlightColor?: (highlightId: string) => HighlightColor | undefined
}) {
  const { i18n } = useLingui()
  const color = link.highlightId === null ? undefined : highlightColor?.(link.highlightId)
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate text-[14.5px] font-medium">{noteName(link, intlLocale(i18n.locale))}</span>
      {link.kind === 'passage' && (
        <span
          className={cn(
            'mt-0.5 truncate self-start rounded px-1 text-[12.5px] text-r-muted',
            color && `${SWATCH[color]} text-r-ink`,
          )}
          data-color={color}
          data-testid="notes-panel-passage"
        >
          {link.passage}
        </span>
      )}
    </span>
  )
}

/** A list of notes under its heading, named for the list's screen readers. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section className="mt-5">
      <h3 id={id} className="eyebrow mb-1.5 px-2 text-r-muted">
        {title}
      </h3>
      <ul aria-labelledby={id} className="flex flex-col">
        {children}
      </ul>
    </section>
  )
}

/** What attaches a note somewhere else from its row: its button's words, and where to, or null when nowhere is left. */
interface RowAction {
  label: string
  /** The label with the note's name, as several rows have the same button. */
  name: string
  testId: string
  to: () => NoteLinkRequest | null
}

/** A note in the list, with what attaches it somewhere else, if anything does. */
function NoteItem({
  link,
  action,
  onAttached,
  children,
}: {
  link: NoteLinkView
  action: RowAction | null
  onAttached: () => void
  children: ReactNode
}) {
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)
  const attach = async (to: NoteLinkRequest | null) => {
    if (sending) return
    setSending(true)
    const attached = to !== null && (await attachNote(link.noteId, to)).ok
    setSending(false)
    setFailed(!attached)
    if (attached) onAttached()
  }
  return (
    <li>
      {children}
      {action && (
        <button
          type="button"
          onClick={() => void attach(action.to())}
          aria-label={action.name}
          aria-busy={sending || undefined}
          className="ml-2 inline-flex min-h-11 items-center text-[13px] font-medium text-r-accent underline-offset-2 hover:underline"
          data-testid={action.testId}
        >
          {action.label}
        </button>
      )}
      {failed && (
        <p role="alert" className="px-2 text-[13px]">
          {ATTACH_FAILED}
        </p>
      )}
    </li>
  )
}

/** What the panel can do with notes in the page's text, while the page has a paragraph to put one below. */
export interface NotesInText {
  /** Opens a new strip below the first paragraph in view. */
  onWrite: () => void
  /** Where a note shown in the text now would go: below the first paragraph in view. */
  placeInView: () => NoteLinkRequest | null
  /** The note open to write in there, which its row goes to instead of opening it twice. */
  writing: string | null
  onGoToWriting: () => void
}

/**
 * The reader's handwritten notes in this book: those on this page, with a thumbnail and ways to start another or attach
 * one there is, those elsewhere in the book by their place, which open the book there, and last those whose page is
 * gone. A note on this page opens in the panel, or on its own page on a phone.
 */
export function NotesPanel({
  notes,
  newNote,
  bookTitle,
  heading,
  onClose,
  onNavigate,
  highlightColor,
  view = LIST,
  onView,
  notesOpenHere = true,
  inText,
}: {
  notes: PanelNotes
  /** The new note page's params for a note on this page. */
  newNote: NewNoteSearch
  /** The book's title, which a new note names until it is made. */
  bookTitle: string
  heading: ReactNode
  onClose: () => void
  /** Called as a link here is followed, so a sheet can close. */
  onNavigate?: () => void
  /** The colour of a highlight in this book, by its id, for a note made from it; none once it is deleted. */
  highlightColor?: (highlightId: string) => HighlightColor | undefined
  /** What the panel shows. Without `onView` it is always the list, and notes open on their own page. */
  view?: PanelView
  onView?: (view: PanelView) => void
  inText?: NotesInText
  /** Whether a note opens in the panel; false on a phone, where each opens on its own page. */
  notesOpenHere?: boolean
}) {
  /** What the panel shows now, for a new note stored only after the reader has left it. */
  const shown = useRef(view)
  shown.current = view
  /** Back from the notes to attach, focus goes to the button that opened them. */
  const attachButton = useRef<HTMLButtonElement>(null)
  const lastKind = useRef(view.kind)
  useEffect(() => {
    if (view.kind === 'list' && lastKind.current === 'attach') attachButton.current?.focus()
    lastKind.current = view.kind
  }, [view.kind])
  /** Opens a note in the panel on a plain click when the panel can show one; any other click follows the link. */
  const openHere = (next: NoteToOpen) => (event: MouseEvent) => {
    if (inText && next.kind === 'note' && next.id === inText.writing && isPlainClick(event)) {
      event.preventDefault()
      inText.onGoToWriting()
      return
    }
    if (onView && notesOpenHere && isPlainClick(event)) {
      event.preventDefault()
      onView(panelViewOf(next))
      return
    }
    onNavigate?.()
  }
  if (view.kind === 'attach') {
    return (
      <AttachNote
        link={view.link}
        onAttached={() => {
          notes.reload()
          onView?.(LIST)
        }}
        onBack={() => onView?.(LIST)}
        onClose={onClose}
        onOpenNote={(id, event) => openHere({ kind: 'note', id })(event)}
      />
    )
  }
  if (view.kind !== 'list') {
    return (
      <PanelNote
        key={view.session}
        view={view}
        bookTitle={bookTitle}
        onBack={() => onView?.(LIST)}
        onClose={onClose}
        onChanged={notes.reload}
        onCreated={(id) => {
          const { current } = shown
          if (current.kind === 'new' && current.session === view.session)
            onView?.({ kind: 'note', id, session: view.session })
        }}
        onAttach={(link) => onView?.({ kind: 'attach', link })}
      />
    )
  }
  return (
    <PanelListShell heading={heading} onClose={onClose}>
      {notes.state === 'ready' ? (
        <ReadyNotesList
          notes={notes}
          newNote={newNote}
          onNavigate={onNavigate}
          highlightColor={highlightColor}
          inText={inText}
          onOpenHere={openHere}
          onAttach={onView ? (link) => onView({ kind: 'attach', link }) : undefined}
          attachButtonRef={attachButton}
        />
      ) : (
        <NotesPanelStatus state={notes.state} onRetry={notes.reload} />
      )}
    </PanelListShell>
  )
}

/** Loading or failure placeholder for the notes list panel. */
function NotesPanelStatus({ state, onRetry }: { state: 'loading' | 'failed'; onRetry: () => void }) {
  const { t } = useLingui()
  if (state === 'loading') {
    return (
      <p className="mt-5 px-2 text-[14px] text-r-muted" data-testid="notes-panel-loading">
        <Trans>Loading your notes…</Trans>
      </p>
    )
  }
  return (
    <div className="mt-5 px-2 text-[14px] text-r-muted" data-testid="notes-panel-failed">
      <p>
        <Trans>Your notes couldn’t be loaded.</Trans>
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-2 inline-flex min-h-11 items-center font-medium text-r-accent underline-offset-2 hover:underline"
        data-testid="notes-panel-retry"
      >
        {t`Try again`}
      </button>
    </div>
  )
}

/** Page-level actions below “On this page”: start a new note, write in the text, or attach an existing one. */
function HereSectionActions({
  newNote,
  newLink,
  onNavigate,
  inText,
  onOpenHere,
  onAttach,
  attachButtonRef,
}: {
  newNote: NewNoteSearch
  newLink: NoteLinkRequest | null
  onNavigate?: () => void
  inText?: NotesInText
  onOpenHere: (next: NoteToOpen) => (event: MouseEvent) => void
  onAttach?: (link: NoteLinkRequest) => void
  attachButtonRef: Ref<HTMLButtonElement>
}) {
  const { t } = useLingui()
  return (
    <>
      <Link
        to="/account/notes/new"
        search={newNote}
        onClick={newLink ? onOpenHere({ kind: 'new', link: newLink }) : onNavigate}
        className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-full border border-r-line px-4 text-[14px] font-medium transition hover:border-r-accent/50"
        data-testid="reader-new-note"
      >
        <Plus className="size-4" aria-hidden />
        {t`New note on this page`}
      </Link>
      {inText && (
        <div className="mt-2">
          <button
            type="button"
            onClick={inText.onWrite}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-r-line px-4 text-[14px] font-medium transition hover:border-r-accent/50"
            data-testid="notes-panel-write"
          >
            <PenLine className="size-4" aria-hidden />
            {t`Write in the text`}
          </button>
        </div>
      )}
      {onAttach && newLink && (
        <div className="mt-2">
          <AttachButton ref={attachButtonRef} onClick={() => onAttach(newLink)} />
        </div>
      )}
    </>
  )
}

/** Sections of notes on this page, elsewhere in the book, and those whose page is gone. */
function ReadyNotesList({
  notes,
  newNote,
  onNavigate,
  highlightColor,
  inText,
  onOpenHere,
  onAttach,
  attachButtonRef,
}: {
  notes: PanelNotes
  newNote: NewNoteSearch
  onNavigate?: () => void
  highlightColor?: (highlightId: string) => HighlightColor | undefined
  inText?: NotesInText
  onOpenHere: (next: NoteToOpen) => (event: MouseEvent) => void
  onAttach?: (link: NoteLinkRequest) => void
  attachButtonRef: Ref<HTMLButtonElement>
}) {
  const { t, i18n } = useLingui()
  const pageColor = resolvePageColor('auto', useSiteDark())
  const newLink = linkOfSearch(newNote)
  const { here, elsewhere, missing } = notes.split
  const nameOf = (link: NoteLinkView) => noteName(link, intlLocale(i18n.locale))
  /** Puts a note attached to this page, but not yet in its text, below the first paragraph in view. */
  const showAction = (link: NoteLinkView): RowAction | null => {
    if (!inText || link.kind !== 'page' || link.strip) return null
    const name = nameOf(link)
    return {
      label: t`Show in the text`,
      name: t`Show in the text: ${name}`,
      testId: 'notes-panel-show',
      to: inText.placeInView,
    }
  }
  /** Attaches a note whose page is gone to the page the reader is on. */
  const attachAction = (link: NoteLinkView): RowAction | null => {
    if (!newLink) return null
    const name = nameOf(link)
    return {
      label: t`Attach to this page`,
      name: t`Attach to this page: ${name}`,
      testId: 'notes-panel-reattach',
      to: () => newLink,
    }
  }
  return (
    <>
      <Section title={t`On this page`}>
        {here.map((link) => (
          <NoteItem key={link.noteId} link={link} action={showAction(link)} onAttached={notes.reload}>
            <Link
              to="/account/notes/$id"
              params={{ id: link.noteId }}
              className={ROW}
              onClick={onOpenHere({ kind: 'note', id: link.noteId })}
              data-testid="notes-panel-note"
            >
              <NoteThumbnail
                note={{ id: link.noteId, revision: link.revision }}
                pageColor={pageColor}
                className="w-9 shrink-0 rounded-sm"
              />
              <NoteLabel link={link} highlightColor={highlightColor} />
            </Link>
          </NoteItem>
        ))}
      </Section>
      {here.length === 0 && (
        <p className="px-2 text-[14px] text-r-muted" data-testid="notes-panel-none-here">
          <Trans>No notes on this page yet.</Trans>
        </p>
      )}
      <HereSectionActions
        newNote={newNote}
        newLink={newLink}
        onNavigate={onNavigate}
        inText={inText}
        onOpenHere={onOpenHere}
        onAttach={onAttach}
        attachButtonRef={attachButtonRef}
      />
      {elsewhere.length > 0 && (
        <Section title={t`Elsewhere in this book`}>
          {elsewhere.map((link) => (
            <li key={link.noteId}>
              <AppLink
                href={link.place?.pageHref ?? ''}
                preload={false}
                onClick={onNavigate}
                className={`${ROW} justify-between`}
                data-testid="notes-panel-elsewhere"
              >
                <NoteLabel link={link} highlightColor={highlightColor} />
                <span className="shrink-0 text-[12.5px] text-r-muted">
                  {link.place && pageLabelText(i18n, link.place.label)}
                </span>
              </AppLink>
            </li>
          ))}
        </Section>
      )}
      {missing.length > 0 && (
        <Section title={t`Not found in this book`}>
          {missing.map((link) => (
            <NoteItem key={link.noteId} link={link} action={attachAction(link)} onAttached={notes.reload}>
              <Link
                to="/account/notes/$id"
                params={{ id: link.noteId }}
                onClick={onOpenHere({ kind: 'note', id: link.noteId })}
                className={ROW}
                data-testid="notes-panel-missing"
              >
                <NoteLabel link={link} highlightColor={highlightColor} />
              </Link>
            </NoteItem>
          ))}
        </Section>
      )}
    </>
  )
}

/** The panel's list frame: header bar with Close and scrollable body. */
function PanelListShell({
  heading,
  onClose,
  children,
}: {
  heading: ReactNode
  onClose: () => void
  children: ReactNode
}) {
  return (
    <div className="flex h-full min-h-0 flex-col font-sans text-r-ink" data-testid="notes-panel">
      <div className="flex items-center gap-1 border-b border-r-line py-2 pr-2 pl-5">
        <div className="min-w-0 flex-1">{heading}</div>
        <ClosePanelButton onClose={onClose} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">{children}</div>
    </div>
  )
}
