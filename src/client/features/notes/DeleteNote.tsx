import { Trans, useLingui } from '@lingui/react/macro'
import { Trash2 } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { Button, Notice } from '~/client/features/account/ui'
import { DialogTitle, Modal } from '~/client/features/admin/ConfirmDialog'
import { deleteNote } from './notes-client'

/**
 * A button that deletes a note for good, after a dialog asks first. Cancelling deletes nothing; a delete that doesn't
 * go through says so and leaves the note.
 */
export function DeleteNote({
  id,
  name,
  label,
  className,
  children,
  onDeleted,
}: {
  id: string
  /** The note's title or date, which the dialog names. */
  name: string
  /** The button's accessible name. */
  label: string
  className?: string
  children: ReactNode
  onDeleted: () => void
}) {
  const { t } = useLingui()
  const titleId = useId()
  const [open, setOpen] = useState(false)
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)

  const close = () => {
    setOpen(false)
    setFailed(false)
  }

  const confirm = async () => {
    setSending(true)
    const result = await deleteNote(id)
    setSending(false)
    if (!result.ok && result.problem !== 'not_found') {
      setFailed(true)
      return
    }
    setOpen(false)
    onDeleted()
  }

  return (
    <>
      <button
        type="button"
        aria-label={label}
        title={label}
        className={className}
        onClick={() => setOpen(true)}
        data-testid="note-delete"
      >
        {children}
      </button>
      <Modal open={open} labelledBy={titleId} onClose={close}>
        <DialogTitle id={titleId}>{t`Delete this note?`}</DialogTitle>
        <p className="mt-3 text-[15px] leading-relaxed text-muted">
          <Trans>“{name}” will be deleted for good, with everything on its page. This can’t be undone.</Trans>
        </p>
        {failed && (
          <Notice kind="error" data-testid="note-delete-error">
            <Trans>The note couldn’t be deleted. Check your connection and try again.</Trans>
          </Notice>
        )}
        <div className="mt-6 flex flex-wrap gap-3">
          <Button
            type="button"
            variant="danger"
            onClick={confirm}
            disabled={sending}
            aria-busy={sending || undefined}
            data-testid="note-delete-confirm"
          >
            <Trash2 className="size-[18px]" aria-hidden />
            {t`Delete`}
          </Button>
          <Button type="button" variant="secondary" onClick={close} data-testid="note-delete-cancel">
            {t`Cancel`}
          </Button>
        </div>
      </Modal>
    </>
  )
}
