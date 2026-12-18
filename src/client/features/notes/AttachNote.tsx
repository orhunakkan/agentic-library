import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { Search } from 'lucide-react'
import { type MouseEvent, useCallback, useEffect, useRef, useState } from 'react'
import { getNotesList } from '~/server/account-functions'
import { intlLocale } from '~/shared/i18n/intl-locale'
import type { NoteLinkRequest, NoteListRow, NotesListState } from '~/shared/notes/contract'
import { resolvePageColor } from '~/shared/notes/palette'
import { NOTES_QUERY_MAX, parseNotesSearch } from '~/shared/notes/search'
import { NoteThumbnail } from './NoteCard'
import { noteName } from './note-dates'
import { attachNote } from './notes-client'
import { PanelHeader } from './PanelHeader'
import { useSiteDark } from './use-site-dark'

/** How long the search waits after the last key before it asks for the notes that match. */
const TYPING_DELAY_MS = 300

const wordsOf = (typed: string) => parseNotesSearch({ q: typed }).q ?? null

/** The note that couldn't be attached: with the id of the one its highlight has already, when that is why. */
type Refusal = { holder: string | null }

/** Says that a note couldn't be attached, wherever one was asked for. */
export const ATTACH_FAILED = (
  <Trans>The note couldn’t be attached. Check your connection, or open the book again if it has changed.</Trans>
)

/**
 * The reader's notes, newest first, to attach one of them to `link`: a page of the book, or one of its highlights. A
 * search narrows them by title and by the handwriting AI has read. One press attaches a note, which moves it there
 * when it was attached elsewhere.
 */
export function AttachNote({
  link,
  onAttached,
  onBack,
  onClose,
  onOpenNote,
}: {
  link: NoteLinkRequest
  onAttached: () => void
  onBack: () => void
  onClose: () => void
  /** Opens the note the highlight has already, as its link is followed. */
  onOpenNote: (id: string, event: MouseEvent) => void
}) {
  const { t } = useLingui()
  const [typed, setTyped] = useState('')
  const words = wordsOf(typed)
  const [loaded, setLoaded] = useState<NotesListState | 'loading' | 'failed'>('loading')
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  /** The note being attached, so a second press sends nothing. */
  const attaching = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])

  /** The latest search, so an answer to older words is dropped. */
  const latest = useRef(0)
  const load = useCallback((query: string | null) => {
    const call = ++latest.current
    const arrived = (next: NotesListState | 'failed') => {
      if (call === latest.current) setLoaded(next)
    }
    getNotesList({ data: { q: query } }).then(arrived, () => arrived('failed'))
  }, [])

  const first = useRef(true)
  useEffect(() => {
    const timer = setTimeout(() => load(words), first.current ? 0 : TYPING_DELAY_MS)
    first.current = false
    return () => {
      clearTimeout(timer)
      latest.current++
    }
  }, [load, words])

  const attach = async (id: string) => {
    if (attaching.current) return
    attaching.current = true
    setRefusal(null)
    const result = await attachNote(id, link)
    attaching.current = false
    if (result.ok) onAttached()
    else setRefusal({ holder: result.problem === 'linked' ? result.noteId : null })
  }

  const holder = refusal?.holder ?? null

  return (
    <div className="flex h-full min-h-0 flex-col font-sans text-r-ink" data-testid="notes-panel">
      <PanelHeader title={t`Attach a note`} headingRef={heading} onBack={onBack} onClose={onClose} />
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
        <search className="relative mt-4 block px-2">
          <Search
            className="pointer-events-none absolute top-1/2 left-5 size-4 -translate-y-1/2 text-r-muted"
            aria-hidden
          />
          <input
            type="search"
            value={typed}
            maxLength={NOTES_QUERY_MAX}
            onChange={(event) => setTyped(event.target.value)}
            placeholder={t`Titles and the text of pages`}
            aria-label={t`Search your notes`}
            className="h-11 w-full rounded-xl border border-r-line bg-r-paper pr-3 pl-9 text-[16px] text-r-ink outline-none placeholder:text-r-muted focus:border-r-accent"
            data-testid="attach-note-search"
          />
        </search>
        {refusal && (
          <p role="alert" className="mt-4 px-2 text-[14px]" data-testid="attach-note-refused">
            {holder === null ? (
              ATTACH_FAILED
            ) : (
              <Trans>
                This highlight has a note already.{' '}
                <Link
                  to="/account/notes/$id"
                  params={{ id: holder }}
                  onClick={(event) => onOpenNote(holder, event)}
                  className="font-medium text-r-accent underline underline-offset-2"
                >
                  Open that note
                </Link>
              </Trans>
            )}
          </p>
        )}
        <div className="mt-4">
          <AttachNoteResults loaded={loaded} onRetry={() => load(words)} onChoose={(id) => void attach(id)} />
        </div>
      </div>
    </div>
  )
}

/** Loading indicator, retry prompt, or selectable list of the reader's notes. */
function AttachNoteResults({
  loaded,
  onRetry,
  onChoose,
}: {
  loaded: NotesListState | 'loading' | 'failed'
  onRetry: () => void
  onChoose: (id: string) => void
}) {
  const { t } = useLingui()
  if (loaded === 'loading') {
    return (
      <p className="px-2 text-[14px] text-r-muted">
        <Trans>Loading your notes…</Trans>
      </p>
    )
  }
  if (loaded === 'failed') {
    return (
      <div className="px-2 text-[14px] text-r-muted" data-testid="attach-note-failed">
        <p>
          <Trans>Your notes couldn’t be loaded.</Trans>
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 inline-flex min-h-11 items-center font-medium text-r-accent underline-offset-2 hover:underline"
          data-testid="attach-note-retry"
        >
          {t`Try again`}
        </button>
      </div>
    )
  }
  return <NoteChoices list={loaded} onChoose={onChoose} />
}

/** The notes found, each a button that attaches it, or that there are none. */
function NoteChoices({ list, onChoose }: { list: NotesListState; onChoose: (id: string) => void }) {
  const { t } = useLingui()
  const pageColor = resolvePageColor(list.pageColor, useSiteDark())
  return (
    <>
      <p role="status" className="px-2 text-[14px] text-r-muted empty:hidden">
        {list.total === 0 ? (
          <Trans>You have no notes yet.</Trans>
        ) : (
          list.notes.length === 0 && <Trans>No notes match.</Trans>
        )}
      </p>
      {list.notes.length > 0 && (
        <ul aria-label={t`Your notes`} className="flex flex-col">
          {list.notes.map((note) => (
            <li key={note.id}>
              <button
                type="button"
                onClick={() => onChoose(note.id)}
                className="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition hover:bg-r-line/40 eink:hover:bg-transparent"
                data-testid="attach-note"
              >
                <NoteThumbnail note={note} pageColor={pageColor} className="w-9 shrink-0 rounded-sm" />
                <NoteChoiceLabel note={note} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/** A note's name, and the book it would leave. */
function NoteChoiceLabel({ note }: { note: NoteListRow }) {
  const { i18n } = useLingui()
  const book = note.book?.title
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate text-[14.5px] font-medium">{noteName(note, intlLocale(i18n.locale))}</span>
      {book !== undefined && (
        <span className="text-[12.5px] text-r-muted">
          <Trans>
            On <cite>{book}</cite>; attaching moves it here
          </Trans>
        </span>
      )}
    </span>
  )
}
