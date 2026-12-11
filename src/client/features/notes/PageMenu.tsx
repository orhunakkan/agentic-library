import { Trans, useLingui } from '@lingui/react/macro'
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '~/client/features/account/ui'
import { DialogTitle, Modal } from '~/client/features/admin/ConfirmDialog'

const ICON_BUTTON =
  'inline-flex size-9 items-center justify-center rounded-full text-muted transition hover:bg-panel hover:text-ink'

/**
 * A page's small menu beside its caption: Move up, Move down and Delete page, as buttons rather than a drag, which
 * would fight the pen and leave out a keyboard and a screen reader. The first page has no Move up, the last no Move
 * down, and a note's only page has no menu. An empty page is deleted at once; a page with ink asks first. Either can
 * be undone.
 */
export function PageMenu({
  number,
  total,
  inked,
  onMove,
  onDelete,
}: {
  /** The page's place in the note, from 1. */
  number: number
  total: number
  /** Whether the page holds any ink, so deleting it asks first. */
  inked: boolean
  onMove: (by: -1 | 1) => void
  onDelete: () => void
}) {
  const { t } = useLingui()
  const titleId = useId()
  const [asking, setAsking] = useState(false)
  if (total === 1) return null

  const remove = () => (inked ? setAsking(true) : onDelete())
  const confirm = () => {
    setAsking(false)
    onDelete()
  }

  return (
    <>
      <fieldset
        aria-label={t`Page ${number}`}
        className="m-0 flex min-w-0 items-center gap-1 border-0 p-0"
        data-testid="note-page-menu"
      >
        {number > 1 && (
          <button
            type="button"
            aria-label={t`Move page ${number} up`}
            title={t`Move up`}
            className={ICON_BUTTON}
            onClick={() => onMove(-1)}
            data-move="up"
            data-testid="note-page-up"
          >
            <ArrowUp className="size-[18px]" aria-hidden />
          </button>
        )}
        {number < total && (
          <button
            type="button"
            aria-label={t`Move page ${number} down`}
            title={t`Move down`}
            className={ICON_BUTTON}
            onClick={() => onMove(1)}
            data-move="down"
            data-testid="note-page-down"
          >
            <ArrowDown className="size-[18px]" aria-hidden />
          </button>
        )}
        <button
          type="button"
          aria-label={t`Delete page ${number}`}
          title={t`Delete page`}
          className={`${ICON_BUTTON} hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/40 dark:hover:text-red-300`}
          onClick={remove}
          data-testid="note-page-delete"
        >
          <Trash2 className="size-[18px]" aria-hidden />
        </button>
      </fieldset>
      <Modal open={asking} labelledBy={titleId} onClose={() => setAsking(false)}>
        <DialogTitle id={titleId}>{t`Delete page ${number}?`}</DialogTitle>
        <p className="mt-3 text-[15px] leading-relaxed text-muted">
          <Trans>Everything on it goes with it. You can undo this until you leave the note.</Trans>
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button type="button" variant="danger" onClick={confirm} data-testid="note-page-delete-confirm">
            <Trash2 className="size-[18px]" aria-hidden />
            {t`Delete page`}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => setAsking(false)}
            data-testid="note-page-delete-cancel"
          >
            {t`Cancel`}
          </Button>
        </div>
      </Modal>
    </>
  )
}
