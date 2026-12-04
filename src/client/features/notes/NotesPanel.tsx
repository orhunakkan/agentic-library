import { Link } from '@tanstack/react-router'
import { Plus, X } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { AppLink } from '~/client/components/AppLink'
import type { NoteLinkView } from '~/shared/notes/contract'
import { resolvePageColor } from '~/shared/notes/palette'
import type { NewNoteSearch } from './link-search'
import { NoteThumbnail } from './NoteCard'
import { noteName } from './note-dates'
import type { SplitNoteLinks } from './note-links'
import { useSiteDark } from './use-site-dark'

/** The notes the panel lists: loading, ready, or not loaded, which a retry loads again. */
export interface PanelNotes {
  state: 'loading' | 'ready' | 'failed'
  split: SplitNoteLinks
  reload: () => void
}

const ROW = 'flex min-h-11 items-center gap-3 rounded-lg px-2 py-1.5 transition hover:bg-r-line/40'

const nameOf = (link: NoteLinkView) => noteName({ title: link.title, createdAt: link.createdAt })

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

/**
 * The reader's handwritten notes in this book: those on this page, with a thumbnail and a way to start another, those
 * elsewhere in the book by their place, which open the book there, and last those whose page is gone. A note on this
 * page opens on its own page.
 */
export function NotesPanel({
  notes,
  newNote,
  heading,
  onClose,
  onNavigate,
}: {
  notes: PanelNotes
  /** The new note page's params for a note on this page. */
  newNote: NewNoteSearch
  heading: ReactNode
  onClose: () => void
  /** Called as a link here is followed, so a sheet can close. */
  onNavigate?: () => void
}) {
  const pageColor = resolvePageColor('auto', useSiteDark())
  const { here, elsewhere, missing } = notes.split
  return (
    <div className="flex h-full min-h-0 flex-col font-sans text-r-ink" data-testid="notes-panel">
      <div className="flex items-center gap-1 border-b border-r-line py-2 pr-2 pl-5">
        <div className="min-w-0 flex-1">{heading}</div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close handwritten notes"
          data-testid="notes-panel-close"
          className="grid size-11 shrink-0 place-items-center rounded-full transition hover:bg-r-line/60"
        >
          <X className="size-5" aria-hidden />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
        {notes.state === 'loading' && (
          <p className="mt-5 px-2 text-[14px] text-r-muted" data-testid="notes-panel-loading">
            Loading your notes…
          </p>
        )}
        {notes.state === 'failed' && (
          <div className="mt-5 px-2 text-[14px] text-r-muted" data-testid="notes-panel-failed">
            <p>Your notes couldn’t be loaded.</p>
            <button
              type="button"
              onClick={notes.reload}
              className="mt-2 inline-flex min-h-11 items-center font-medium text-r-accent underline-offset-2 hover:underline"
              data-testid="notes-panel-retry"
            >
              Try again
            </button>
          </div>
        )}
        {notes.state === 'ready' && (
          <>
            <Section title="On this page">
              {here.map((link) => (
                <li key={link.noteId}>
                  <Link
                    to="/account/notes/$id"
                    params={{ id: link.noteId }}
                    className={ROW}
                    onClick={onNavigate}
                    data-testid="notes-panel-note"
                  >
                    <NoteThumbnail
                      note={{ id: link.noteId, revision: link.revision }}
                      pageColor={pageColor}
                      className="w-9 shrink-0 rounded-sm"
                    />
                    <span className="min-w-0 truncate text-[14.5px] font-medium">{nameOf(link)}</span>
                  </Link>
                </li>
              ))}
            </Section>
            {here.length === 0 && (
              <p className="px-2 text-[14px] text-r-muted" data-testid="notes-panel-none-here">
                No notes on this page yet.
              </p>
            )}
            <Link
              to="/account/notes/new"
              search={newNote}
              onClick={onNavigate}
              className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-full border border-r-line px-4 text-[14px] font-medium transition hover:border-r-accent/50"
              data-testid="reader-new-note"
            >
              <Plus className="size-4" aria-hidden />
              New note on this page
            </Link>
            {elsewhere.length > 0 && (
              <Section title="Elsewhere in this book">
                {elsewhere.map((link) => (
                  <li key={link.noteId}>
                    <AppLink
                      href={link.place?.pageHref ?? ''}
                      preload={false}
                      onClick={onNavigate}
                      className={`${ROW} justify-between`}
                      data-testid="notes-panel-elsewhere"
                    >
                      <span className="min-w-0 truncate text-[14.5px] font-medium">{nameOf(link)}</span>
                      <span className="shrink-0 text-[12.5px] text-r-muted">{link.place?.label}</span>
                    </AppLink>
                  </li>
                ))}
              </Section>
            )}
            {missing.length > 0 && (
              <Section title="Not found in this book">
                {missing.map((link) => (
                  <li key={link.noteId}>
                    <Link
                      to="/account/notes/$id"
                      params={{ id: link.noteId }}
                      onClick={onNavigate}
                      className={ROW}
                      data-testid="notes-panel-missing"
                    >
                      <span className="min-w-0 truncate text-[14.5px] font-medium">{nameOf(link)}</span>
                    </Link>
                  </li>
                ))}
              </Section>
            )}
          </>
        )}
      </div>
    </div>
  )
}
