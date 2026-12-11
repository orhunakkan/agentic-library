import { Trans, useLingui } from '@lingui/react/macro'
import { Check, Pencil, X } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Notice } from '~/client/features/account/ui'
import { parseNoteTitle } from '~/shared/notes/format'
import { NOTE_TITLE_MAX } from '~/shared/notes/limits'

const iconButton =
  'inline-flex size-10 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-panel hover:text-ink'

/**
 * The note's title as its heading, renamed in place: Rename opens a field, Enter or Save keeps it, and Escape or Cancel
 * leaves the title as it was. An empty title clears it, and the heading shows the day the note was made.
 */
export function NoteTitle({
  name,
  title,
  onRename,
}: {
  /** What the heading shows: the title, or the date when there is none. */
  name: string
  title: string | null
  /** Saves a title (null to clear it), answering whether it went through. */
  onRename: (title: string | null) => Promise<boolean>
}) {
  const { t } = useLingui()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [failed, setFailed] = useState(false)
  const [sending, setSending] = useState(false)

  const start = () => {
    setDraft(title ?? '')
    setFailed(false)
    setEditing(true)
  }

  const save = async (event: FormEvent) => {
    event.preventDefault()
    const cleaned = parseNoteTitle(draft)
    if (cleaned === undefined) return setFailed(true)
    setSending(true)
    const saved = await onRename(cleaned)
    setSending(false)
    setFailed(!saved)
    if (saved) setEditing(false)
  }

  if (!editing) {
    return (
      <div className="flex min-w-0 items-center gap-1">
        <h1
          className="truncate font-display text-[24px] font-bold tracking-[-0.02em] text-ink"
          data-testid="note-title"
          suppressHydrationWarning
        >
          {name}
        </h1>
        <button type="button" aria-label={t`Rename note`} title={t`Rename note`} className={iconButton} onClick={start}>
          <Pencil className="size-4" aria-hidden />
        </button>
      </div>
    )
  }
  return (
    <form className="min-w-0 flex-1" onSubmit={save}>
      <div className="flex items-center gap-1">
        <input
          aria-label={t`Title`}
          value={draft}
          maxLength={NOTE_TITLE_MAX}
          placeholder={name}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setEditing(false)
          }}
          className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-page px-3 font-display text-[20px] font-bold text-ink outline-none focus:border-accent focus:ring-4 focus:ring-accent/15"
          data-testid="note-title-input"
          // biome-ignore lint/a11y/noAutofocus: the reader just pressed Rename, so the field they asked for takes the focus
          autoFocus
        />
        <button
          type="submit"
          aria-label={t`Save title`}
          title={t`Save title`}
          className={iconButton}
          disabled={sending}
        >
          <Check className="size-4" aria-hidden />
        </button>
        <button
          type="button"
          aria-label={t`Cancel renaming`}
          title={t`Cancel renaming`}
          className={iconButton}
          onClick={() => setEditing(false)}
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      {failed && (
        <Notice kind="error" data-testid="note-title-error">
          <Trans>
            The note couldn’t be renamed. A title can be up to {NOTE_TITLE_MAX} characters; check your connection and
            try again.
          </Trans>
        </Notice>
      )}
    </form>
  )
}
