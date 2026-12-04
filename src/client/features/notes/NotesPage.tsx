import { Link } from '@tanstack/react-router'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import type { NoteListRow } from '~/shared/notes/contract'
import { type PageColorChoice, resolvePageColor } from '~/shared/notes/palette'
import { NoteCard } from './NoteCard'
import { useSiteDark } from './use-site-dark'

/** The Notes list: a way to start a new note, and a card for each note, newest-updated first. */
export function NotesPage({ notes: loaded, pageColor }: { notes: NoteListRow[]; pageColor: PageColorChoice }) {
  /** Notes deleted here, left out of the list at once; the list itself is always the loader's latest. */
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(new Set())
  const notes = deleted.size === 0 ? loaded : loaded.filter((note) => !deleted.has(note.id))
  const color = resolvePageColor(pageColor, useSiteDark())
  const now = Date.now()
  return (
    <main
      id="main"
      className="mx-auto w-full max-w-[1100px] px-4 pt-12 md:px-8 md:pt-16"
      style={{ paddingBottom: 'calc(96px + var(--player-h))' }}
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1
            className="font-display text-[clamp(34px,4vw,48px)] leading-[1.05] font-bold tracking-[-0.03em] text-ink"
            data-testid="notes-title"
          >
            Notes
          </h1>
          <p className="mt-3 max-w-[60ch] text-[16px] leading-relaxed text-muted">
            Notes you write and draw by hand, with a pen or a mouse, on up to 50 pages each. Each one saves itself as
            you go. Start one from a page of a book you’re reading, or from a highlight, and it stays attached there.
          </p>
        </div>
        <Link
          to="/account/notes/new"
          className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-accent-fill px-5 text-[15px] font-semibold text-on-accent transition hover:brightness-105"
          data-testid="notes-new"
        >
          <Plus className="size-[18px]" aria-hidden />
          New note
        </Link>
      </div>
      {notes.length === 0 ? (
        <p className="mt-10 text-[14.5px] text-muted" data-testid="notes-empty">
          No notes yet. Start one with New note: write or draw on its first page, and it saves itself.
        </p>
      ) : (
        <ul
          aria-label="Your notes"
          className="mt-10 grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-x-3 gap-y-5"
        >
          {notes.map((note) => (
            <NoteCard
              key={note.id}
              note={note}
              pageColor={color}
              now={now}
              onDeleted={() => setDeleted((current) => new Set([...current, note.id]))}
            />
          ))}
        </ul>
      )}
    </main>
  )
}
