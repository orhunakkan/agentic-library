import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { ArrowLeft, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { getNewNote, getNoteEditor } from '~/server/account-functions'
import { intlLocale } from '~/shared/i18n/intl-locale'
import type { EditorNote, NoteLinkRequest } from '~/shared/notes/contract'
import type { PageColorChoice } from '~/shared/notes/palette'
import { NoteEditor } from './NoteEditor'
import { noteName } from './note-dates'

/** A note open in the reader's panel: a stored one by its id, or a new one to attach to `link`. */
export type PanelNoteView = { kind: 'note'; id: string } | { kind: 'new'; link: NoteLinkRequest }

type Loaded =
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'ready'; note: EditorNote | null; pageColor: PageColorChoice }

const HEADER_BUTTON =
  'grid size-11 shrink-0 place-items-center rounded-full transition hover:bg-r-line/60 eink:hover:bg-transparent'

/** Closes the reader's handwritten notes panel, from its list or from a note in it. */
export function ClosePanelButton({ onClose }: { onClose: () => void }) {
  const { t } = useLingui()
  return (
    <button
      type="button"
      onClick={onClose}
      aria-label={t`Close handwritten notes`}
      className={HEADER_BUTTON}
      data-testid="notes-panel-close"
    >
      <X className="size-5" aria-hidden />
    </button>
  )
}

/**
 * One note beside the reader: a header with the way back to the list, the note's name and a link to its full page, and
 * the editor in its panel layout. A stored note is loaded as its page loads it; a new note opens blank, in the
 * account's page colour, and is stored attached with its first change. `onChanged` is called once the note is made,
 * detached or deleted, so the list behind it can load again.
 */
export function PanelNote({
  view,
  bookTitle,
  onBack,
  onClose,
  onChanged,
  onCreated,
}: {
  view: PanelNoteView
  bookTitle: string
  onBack: () => void
  onClose: () => void
  onChanged: () => void
  /** A new note was made: the panel's view becomes that note, so it opens again as itself. */
  onCreated: (id: string) => void
}) {
  const { t, i18n } = useLingui()
  const locale = intlLocale(i18n.locale)
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' })
  /** The note's id: a stored note's, or a new note's once it is made. */
  const [noteId, setNoteId] = useState(view.kind === 'note' ? view.id : null)
  const [createdAt, setCreatedAt] = useState<string | null>(null)
  /** Counts loads: a save that found the note changed elsewhere loads it again, as its page does. */
  const [attempt, setAttempt] = useState(0)
  /** Where a new note is attached, kept from when it opened: the view becomes the stored note once it is made. */
  const [attach] = useState(() => (view.kind === 'new' ? { link: view.link, bookTitle } : null))
  const noteIdRef = useRef(noteId)
  noteIdRef.current = noteId

  // biome-ignore lint/correctness/useExhaustiveDependencies: a panel note loads once, and again only when a reload asks (`attempt`); the panel opens another note as a new PanelNote
  useEffect(() => {
    let current = true
    const id = noteIdRef.current
    const load: Promise<Loaded> =
      id !== null
        ? getNoteEditor({ data: { id } }).then((state) => ({ state: 'ready', ...state }))
        : getNewNote({ data: { book: view.kind === 'new' ? view.link.book : null } }).then((state) => ({
            state: 'ready',
            note: null,
            pageColor: state.pageColor,
          }))
    load.then(
      (next) => current && setLoaded(next),
      () => current && setLoaded({ state: 'failed' }),
    )
    return () => {
      current = false
    }
  }, [attempt])

  const stored = loaded.state === 'ready' ? loaded.note : null
  const name = stored
    ? noteName(stored, locale)
    : createdAt !== null
      ? noteName({ title: null, createdAt }, locale)
      : view.kind === 'new'
        ? t`New note`
        : t`Note`

  return (
    <div className="flex h-full min-h-0 flex-col font-sans text-r-ink" data-testid="notes-panel" data-panel-note>
      <div className="flex items-center gap-1 border-b border-r-line py-2 pr-2 pl-2">
        <button
          type="button"
          onClick={onBack}
          aria-label={t`Back to notes`}
          className={HEADER_BUTTON}
          data-testid="notes-panel-back"
        >
          <ArrowLeft className="size-5" aria-hidden />
        </button>
        <h2 className="min-w-0 flex-1 truncate font-display text-[16px] font-semibold">{name}</h2>
        {noteId !== null && (
          <Link
            to="/account/notes/$id"
            params={{ id: noteId }}
            className="inline-flex min-h-11 shrink-0 items-center px-2 text-[13px] font-medium text-r-muted underline-offset-2 hover:text-r-ink hover:underline"
            data-testid="notes-panel-full-page"
          >
            {t`Open full page`}
          </Link>
        )}
        <ClosePanelButton onClose={onClose} />
      </div>
      <div className="min-h-0 flex-1">
        {loaded.state === 'loading' && (
          <p className="mt-5 px-5 text-[14px] text-r-muted" data-testid="notes-panel-note-loading">
            <Trans>Opening the note…</Trans>
          </p>
        )}
        {loaded.state === 'failed' && (
          <p className="mt-5 px-5 text-[14px] text-r-muted" data-testid="notes-panel-note-failed">
            <Trans>This note couldn’t be opened here. Check your connection and try again.</Trans>
          </p>
        )}
        {loaded.state === 'ready' && (
          <NoteEditor
            key={attempt}
            layout="panel"
            note={loaded.note}
            attach={loaded.note === null ? attach : null}
            pageColor={loaded.pageColor}
            onCreated={(id) => {
              setNoteId(id)
              setCreatedAt(new Date().toISOString())
              onCreated(id)
              onChanged()
            }}
            onReload={(id) => {
              setNoteId(id)
              noteIdRef.current = id
              setLoaded({ state: 'loading' })
              setAttempt((count) => count + 1)
            }}
            onDeleted={() => {
              onChanged()
              onBack()
            }}
            onDetached={onChanged}
          />
        )}
      </div>
    </div>
  )
}
