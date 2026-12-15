import { Trans, useLingui } from '@lingui/react/macro'
import { Download } from 'lucide-react'
import { keepFromSubmitting } from '~/client/components/BookCard'
import { Button } from '~/client/features/account/ui'
import { useMounted } from '~/client/lib/use-mounted'
import { formatCount } from '~/shared/i18n/intl-format'
import { MAX_BULK_BOOKS } from '~/shared/library/bulk'
import { LIBRARY_STATUS_FILTERS, LIBRARY_STATUS_LABELS } from './library-view'

/** The form every ticked book's checkbox belongs to by its `form` attribute, wherever on the page it is. */
export const BULK_FORM_ID = 'library-bulk'

const MENU =
  'h-11 max-w-[11rem] min-w-0 flex-1 truncate rounded-xl border border-line bg-surface px-3 text-[14px] text-ink outline-none focus-visible:border-accent focus-visible:ring-4 focus-visible:ring-accent/15'
const ACTION = 'h-11! px-4! text-[14px]!'
const GROUP = 'flex min-w-0 items-center gap-2 max-sm:w-full'

/**
 * The library's select mode bar: what to do with the ticked books. It is a plain form, so it works before the page's
 * scripts run, or without them; with them it counts the ticked books and holds its buttons back until there is one.
 */
export function BulkBar({
  shelves,
  picked,
  back,
  onAll,
}: {
  /** The shelves the reader fills themselves; smart ones fill themselves. */
  shelves: readonly { id: string; name: string }[]
  /** How many of the books shown are ticked. */
  picked: number
  /** The page's search, which the server sends the reader back to. */
  back: string
  onAll: () => void
}) {
  const { t, i18n } = useLingui()
  const mounted = useMounted()
  const selected = formatCount(i18n.locale, picked)
  const tooMany = picked > MAX_BULK_BOOKS
  const held = mounted && (picked === 0 || tooMany)
  return (
    <form
      id={BULK_FORM_ID}
      method="post"
      action="/account/library/bulk"
      aria-label={t`Selected books`}
      data-testid="library-bulk-bar"
      className="sticky z-20 mt-10 flex max-h-[50dvh] flex-wrap overflow-y-auto items-center gap-x-5 gap-y-2 rounded-[18px] border border-line bg-surface p-3 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.45)]"
      style={{ bottom: 'calc(var(--player-h) + 12px)' }}
    >
      <input type="hidden" name="back" value={back} />
      {mounted && (
        <div className={GROUP}>
          <p aria-live="polite" className="text-[14px] font-semibold text-ink tabular" data-testid="library-bulk-count">
            {tooMany ? t`${selected} selected. Choose ${MAX_BULK_BOOKS} at most.` : t`${selected} selected`}
          </p>
          <Button variant="secondary" type="button" onClick={onAll} className={ACTION} data-testid="library-bulk-all">
            <Trans>Select all shown</Trans>
          </Button>
        </div>
      )}
      {shelves.length > 0 && (
        <div className={GROUP}>
          <select name="shelf" aria-label={t`Shelf`} className={MENU} data-testid="library-bulk-shelf">
            {shelves.map((shelf) => (
              <option key={shelf.id} value={shelf.id}>
                {shelf.name}
              </option>
            ))}
          </select>
          <Button
            variant="secondary"
            name="intent"
            value="shelve"
            disabled={held}
            className={ACTION}
            data-testid="library-bulk-shelve"
          >
            <Trans>Add to shelf</Trans>
          </Button>
        </div>
      )}
      <div className={GROUP}>
        <select name="status" aria-label={t`Status`} className={MENU} data-testid="library-bulk-status-menu">
          {LIBRARY_STATUS_FILTERS.map((status) => (
            <option key={status} value={status}>
              {t(LIBRARY_STATUS_LABELS[status])}
            </option>
          ))}
        </select>
        <Button
          variant="secondary"
          name="intent"
          value="status"
          disabled={held}
          className={ACTION}
          data-testid="library-bulk-status"
        >
          <Trans>Set status</Trans>
        </Button>
      </div>
      <Button
        variant="secondary"
        name="intent"
        value="download"
        disabled={held}
        className={ACTION}
        data-testid="library-bulk-download"
      >
        <Download className="size-4" aria-hidden />
        <Trans>Download EPUBs</Trans>
      </Button>
      <div className={GROUP}>
        <Button
          variant="danger"
          name="intent"
          value="remove"
          disabled={held}
          className={ACTION}
          data-testid="library-bulk-remove"
        >
          <Trans>Remove</Trans>
        </Button>
        <label className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2 text-[14px] text-body">
          <input
            type="checkbox"
            name="delete-own"
            onKeyDown={keepFromSubmitting}
            className="size-5 shrink-0 accent-[var(--color-accent-fill)]"
            data-testid="library-bulk-delete-own"
          />
          <Trans>Also delete my own books for good</Trans>
        </label>
      </div>
    </form>
  )
}
