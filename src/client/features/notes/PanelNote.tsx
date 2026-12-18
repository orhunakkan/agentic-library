import { Trans, useLingui } from '@lingui/react/macro'
import { Link, useNavigate } from '@tanstack/react-router'
import { type MouseEvent, useRef, useState } from 'react'
import { isPlainClick } from '~/client/components/AppLink'
import { intlLocale } from '~/shared/i18n/intl-locale'
import type { NoteLinkRequest } from '~/shared/notes/contract'
import { NoteEditor, type NoteEditorHandle } from './NoteEditor'
import { noteName } from './note-dates'
import { AttachButton, PanelHeader } from './PanelHeader'
import { type NoteToOpen, useOpenNote } from './use-open-note'

/**
 * One note beside the reader: a header with the way back to the list, the note's name and a link to its full page, and
 * the editor in its panel layout. A stored note is loaded as its page loads it; a new note opens blank, in the
 * account's page colour, and is stored attached with its first change. `onChanged` is called once the note is made,
 * detached or deleted, or closed with changes saved, so the list behind it can load again.
 */
export function PanelNote({
  view,
  bookTitle,
  onBack,
  onClose,
  onChanged,
  onCreated,
  onAttach,
}: {
  view: NoteToOpen
  bookTitle: string
  onBack: () => void
  onClose: () => void
  onChanged: () => void
  /** A new note was made: the panel's view becomes that note, so it opens again as itself. */
  onCreated: (id: string) => void
  /** The reader would rather attach a note they have, where the new one was to go. */
  onAttach: (link: NoteLinkRequest) => void
}) {
  const { t, i18n } = useLingui()
  const locale = intlLocale(i18n.locale)
  const { loaded, noteId, createdAt, attempt, created, reload } = useOpenNote(view)
  /** Where a new note is attached, kept from when it opened: the view becomes the stored note once it is made. */
  const [attach] = useState(() => (view.kind === 'new' ? { link: view.link, bookTitle } : null))

  const navigate = useNavigate()
  const editor = useRef<NoteEditorHandle>(null)
  /** Opens the note's own page once its changes are saved, as that page loads the note afresh. */
  const openFullPage = async (event: MouseEvent, id: string) => {
    if (!editor.current || !isPlainClick(event)) return
    event.preventDefault()
    const { saved } = await editor.current.settle()
    if (saved || window.confirm(t`This note has changes that aren’t saved yet. Leave anyway?`))
      await navigate({ to: '/account/notes/$id', params: { id } })
  }

  const panelTitle = () => {
    if (loaded.state === 'ready' && loaded.note) return noteName(loaded.note, locale)
    if (createdAt !== null) return noteName({ title: null, createdAt }, locale)
    return view.kind === 'new' ? t`New note` : t`Note`
  }
  const name = panelTitle()

  return (
    <div className="flex h-full min-h-0 flex-col font-sans text-r-ink" data-testid="notes-panel" data-panel-note>
      <PanelHeader title={name} onBack={onBack} onClose={onClose}>
        {noteId !== null && (
          <Link
            to="/account/notes/$id"
            params={{ id: noteId }}
            onClick={(event) => void openFullPage(event, noteId)}
            className="inline-flex min-h-11 shrink-0 items-center px-2 text-[13px] font-medium text-r-muted underline-offset-2 hover:text-r-ink hover:underline"
            data-testid="notes-panel-full-page"
          >
            {t`Open full page`}
          </Link>
        )}
      </PanelHeader>
      {view.kind === 'new' && noteId === null && (
        <div className="px-3 pt-3">
          <AttachButton onClick={() => onAttach(view.link)} />
        </div>
      )}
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
              created(id)
              onCreated(id)
              onChanged()
            }}
            onReload={reload}
            onDeleted={() => {
              onChanged()
              onBack()
            }}
            onDetached={onChanged}
            onSettled={onChanged}
            handle={editor}
          />
        )}
      </div>
    </div>
  )
}
