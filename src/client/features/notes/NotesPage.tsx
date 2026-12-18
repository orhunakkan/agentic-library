import { Trans, useLingui } from '@lingui/react/macro'
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { Plus, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { NoteListRow } from '~/shared/notes/contract'
import { type PageColor, type PageColorChoice, resolvePageColor } from '~/shared/notes/palette'
import { NOTES_QUERY_MAX, parseNotesSearch } from '~/shared/notes/search'
import { NoteCard } from './NoteCard'
import { useSiteDark } from './use-site-dark'

const ACTION = '/account/notes'

/** How long the box waits after the last key before it puts the words in the URL. */
const TYPING_DELAY_MS = 250

const typedQuery = (value: string) => parseNotesSearch({ q: value }).q

/**
 * The search box above the notes, with the words in the URL. Without JavaScript it submits a plain GET form, so the
 * page reloads filtered; with JavaScript, typing updates the URL `TYPING_DELAY_MS` after the last key.
 */
function NotesSearch({ q }: { q: string | null }) {
  const { t } = useLingui()
  const navigate = useNavigate()
  const router = useRouter()
  const [text, setText] = useState(q ?? '')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const stopTyping = () => {
    clearTimeout(timer.current)
    timer.current = undefined
  }
  useEffect(() => () => clearTimeout(timer.current), [])

  const go = (words: string | undefined) => {
    stopTyping()
    void navigate({ to: ACTION, search: words ? { q: words } : {}, replace: true, resetScroll: false })
  }
  const typed = (value: string) => {
    setText(value)
    stopTyping()
    timer.current = setTimeout(() => go(typedQuery(value)), TYPING_DELAY_MS)
  }

  /**
   * Keeps the box in step when the URL's words change from outside it, such as Clear or Back. The box's own changes
   * are left alone: while a key is waiting to be sent, while a newer navigation is under way, or when the URL already
   * holds what the box says, trimmed.
   */
  useEffect(() => {
    if (timer.current !== undefined) return
    if ((parseNotesSearch(router.latestLocation.search).q ?? null) !== q) return
    setText((current) => ((typedQuery(current) ?? null) === q ? current : (q ?? '')))
  }, [q, router])

  return (
    <search className="mt-8 block">
      <form
        method="get"
        action={ACTION}
        onSubmit={(event) => {
          event.preventDefault()
          go(typedQuery(text))
        }}
      >
        <div className="relative max-w-[640px]">
          <Search
            className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-subtle"
            aria-hidden
          />
          <input
            type="search"
            name="q"
            data-testid="notes-search"
            value={text}
            maxLength={NOTES_QUERY_MAX}
            onChange={(event) => typed(event.target.value)}
            placeholder={t`Search titles and the text of pages`}
            aria-label={t`Search notes`}
            className="h-12 w-full rounded-[14px] border border-line bg-surface pr-24 pl-[46px] text-[15px] text-ink outline-none transition placeholder:text-subtle focus:border-accent focus:ring-4 focus:ring-accent/15 [&::-webkit-search-cancel-button]:hidden"
          />
          <button
            type="submit"
            className="absolute top-1/2 right-1.5 flex h-9 -translate-y-1/2 items-center rounded-[10px] px-3 text-[13px] font-medium text-subtle transition hover:bg-panel hover:text-ink"
          >
            {t`Search`}
          </button>
        </div>
      </form>
    </search>
  )
}

/**
 * The Notes list: a way to start a new note, a search by title and by the handwriting AI has read, and a card for
 * each note, newest-updated first. `q` is the search the list is narrowed by, and `total` counts every note.
 */
export function NotesPage({
  notes: loaded,
  pageColor,
  q = null,
  total = loaded.length,
}: {
  notes: NoteListRow[]
  pageColor: PageColorChoice
  q?: string | null
  total?: number
}) {
  /** Notes deleted here, left out of the list at once; the list itself is always the loader's latest. */
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(new Set())
  const notes = deleted.size === 0 ? loaded : loaded.filter((note) => !deleted.has(note.id))
  const searching = q !== null
  const color = resolvePageColor(pageColor, useSiteDark())
  const now = Date.now()
  const { t } = useLingui()
  const shown = notes.length
  const all = total - deleted.size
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
            {t`Notes`}
          </h1>
          <p className="mt-3 max-w-[60ch] text-[16px] leading-relaxed text-muted" data-testid="notes-intro">
            <Trans>
              Notes you write and draw by hand, with a pen or a mouse, on up to 50 pages each. Each one saves itself as
              you go. Start one from a page of a book you’re reading, or from a highlight, and it stays attached there.
              A note’s handwriting can be read by your own AI model, from the note’s page, so you can search it here.
            </Trans>
          </p>
        </div>
        <Link
          to="/account/notes/new"
          className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-accent-fill px-5 text-[15px] font-semibold text-on-accent transition hover:brightness-105"
          data-testid="notes-new"
        >
          <Plus className="size-[18px]" aria-hidden />
          {t`New note`}
        </Link>
      </div>
      {(searching || total > 0) && <NotesSearch q={q} />}
      {searching && notes.length > 0 && (
        <p role="status" className="mt-4 text-[14px] text-muted" data-testid="notes-search-count">
          <Trans>
            Showing {shown} of {all}
          </Trans>
        </p>
      )}
      <NotesListContent
        notes={notes}
        searching={searching}
        pageColor={color}
        now={now}
        onDelete={(id) => setDeleted((current) => new Set([...current, id]))}
      />
    </main>
  )
}

/** Either the empty state (no matches, or no notes yet) or the grid of note cards. */
function NotesListContent({
  notes,
  searching,
  pageColor,
  now,
  onDelete,
}: {
  notes: NoteListRow[]
  searching: boolean
  pageColor: PageColor
  now: number
  onDelete: (id: string) => void
}) {
  const { t } = useLingui()
  if (notes.length === 0) {
    if (searching) {
      return (
        <p role="status" className="mt-8 text-[14.5px] text-muted" data-testid="notes-search-none">
          <Trans>
            No notes match.{' '}
            <Link
              to={ACTION}
              className="font-medium text-accent underline underline-offset-2"
              data-testid="notes-search-clear"
            >
              Clear
            </Link>
          </Trans>
        </p>
      )
    }
    return (
      <p className="mt-10 text-[14.5px] text-muted" data-testid="notes-empty">
        <Trans>No notes yet. Start one with New note: write or draw on its first page, and it saves itself.</Trans>
      </p>
    )
  }
  return (
    <ul
      aria-label={t`Your notes`}
      className="mt-10 grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-x-3 gap-y-5"
    >
      {notes.map((note) => (
        <NoteCard key={note.id} note={note} pageColor={pageColor} now={now} onDeleted={() => onDelete(note.id)} />
      ))}
    </ul>
  )
}
