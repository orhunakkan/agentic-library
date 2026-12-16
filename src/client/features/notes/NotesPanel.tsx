import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { Plus } from 'lucide-react'
import { type MouseEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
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
import { PanelNote, type PanelNoteView } from './PanelNote'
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
  | (PanelNoteView & { session: number })

const LIST: PanelView = { kind: 'list' }

/** Counts the notes opened in a panel, so each opens as its own session. */
let sessions = 0

/** The panel's view of one note, opened afresh. */
export const panelViewOf = (view: PanelNoteView): PanelView => ({ ...view, session: ++sessions })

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

/** A note whose page is gone from the book, with a button that attaches it to the page the reader is on. */
function MissingNote({
  link,
  to,
  onAttached,
  children,
}: {
  link: NoteLinkView
  /** The page to attach it to, or null when there is none to name. */
  to: NoteLinkRequest | null
  onAttached: () => void
  children: ReactNode
}) {
  const { t, i18n } = useLingui()
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)
  const name = noteName(link, intlLocale(i18n.locale))
  const attach = async (page: NoteLinkRequest) => {
    if (sending) return
    setSending(true)
    const result = await attachNote(link.noteId, page)
    setSending(false)
    setFailed(!result.ok)
    if (result.ok) onAttached()
  }
  return (
    <li>
      {children}
      {to && (
        <button
          type="button"
          onClick={() => void attach(to)}
          aria-label={t`Attach to this page: ${name}`}
          aria-busy={sending || undefined}
          className="ml-2 inline-flex min-h-11 items-center text-[13px] font-medium text-r-accent underline-offset-2 hover:underline"
          data-testid="notes-panel-reattach"
        >
          {t`Attach to this page`}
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
  /** Whether a note opens in the panel; false on a phone, where each opens on its own page. */
  notesOpenHere?: boolean
}) {
  const { t, i18n } = useLingui()
  const pageColor = resolvePageColor('auto', useSiteDark())
  /** Back from the notes to attach, focus goes to the button that opened them. */
  const attachButton = useRef<HTMLButtonElement>(null)
  const lastKind = useRef(view.kind)
  useEffect(() => {
    if (view.kind === 'list' && lastKind.current === 'attach') attachButton.current?.focus()
    lastKind.current = view.kind
  }, [view.kind])
  /** Opens a note in the panel on a plain click when the panel can show one; any other click follows the link. */
  const openHere = (next: PanelNoteView) => (event: MouseEvent) => {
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
        onCreated={(id) => onView?.({ kind: 'note', id, session: view.session })}
        onAttach={(link) => onView?.({ kind: 'attach', link })}
      />
    )
  }
  const newLink = linkOfSearch(newNote)
  const { here, elsewhere, missing } = notes.split
  return (
    <div className="flex h-full min-h-0 flex-col font-sans text-r-ink" data-testid="notes-panel">
      <div className="flex items-center gap-1 border-b border-r-line py-2 pr-2 pl-5">
        <div className="min-w-0 flex-1">{heading}</div>
        <ClosePanelButton onClose={onClose} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
        {notes.state === 'loading' && (
          <p className="mt-5 px-2 text-[14px] text-r-muted" data-testid="notes-panel-loading">
            <Trans>Loading your notes…</Trans>
          </p>
        )}
        {notes.state === 'failed' && (
          <div className="mt-5 px-2 text-[14px] text-r-muted" data-testid="notes-panel-failed">
            <p>
              <Trans>Your notes couldn’t be loaded.</Trans>
            </p>
            <button
              type="button"
              onClick={notes.reload}
              className="mt-2 inline-flex min-h-11 items-center font-medium text-r-accent underline-offset-2 hover:underline"
              data-testid="notes-panel-retry"
            >
              {t`Try again`}
            </button>
          </div>
        )}
        {notes.state === 'ready' && (
          <>
            <Section title={t`On this page`}>
              {here.map((link) => (
                <li key={link.noteId}>
                  <Link
                    to="/account/notes/$id"
                    params={{ id: link.noteId }}
                    className={ROW}
                    onClick={openHere({ kind: 'note', id: link.noteId })}
                    data-testid="notes-panel-note"
                  >
                    <NoteThumbnail
                      note={{ id: link.noteId, revision: link.revision }}
                      pageColor={pageColor}
                      className="w-9 shrink-0 rounded-sm"
                    />
                    <NoteLabel link={link} highlightColor={highlightColor} />
                  </Link>
                </li>
              ))}
            </Section>
            {here.length === 0 && (
              <p className="px-2 text-[14px] text-r-muted" data-testid="notes-panel-none-here">
                <Trans>No notes on this page yet.</Trans>
              </p>
            )}
            <Link
              to="/account/notes/new"
              search={newNote}
              onClick={newLink ? openHere({ kind: 'new', link: newLink }) : onNavigate}
              className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-full border border-r-line px-4 text-[14px] font-medium transition hover:border-r-accent/50"
              data-testid="reader-new-note"
            >
              <Plus className="size-4" aria-hidden />
              {t`New note on this page`}
            </Link>
            {onView && newLink && (
              <div className="mt-2">
                <AttachButton ref={attachButton} onClick={() => onView({ kind: 'attach', link: newLink })} />
              </div>
            )}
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
                  <MissingNote key={link.noteId} link={link} to={newLink} onAttached={notes.reload}>
                    <Link
                      to="/account/notes/$id"
                      params={{ id: link.noteId }}
                      onClick={openHere({ kind: 'note', id: link.noteId })}
                      className={ROW}
                      data-testid="notes-panel-missing"
                    >
                      <NoteLabel link={link} highlightColor={highlightColor} />
                    </Link>
                  </MissingNote>
                ))}
              </Section>
            )}
          </>
        )}
      </div>
    </div>
  )
}
