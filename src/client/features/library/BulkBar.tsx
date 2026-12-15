import { Trans, useLingui } from '@lingui/react/macro'
import { Download } from 'lucide-react'
import { type SubmitEvent, useEffect, useRef, useState } from 'react'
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
const ACTION = 'h-11! px-4! text-[14px]! aria-disabled:cursor-not-allowed aria-disabled:opacity-50'
const GROUP = 'flex min-w-0 items-center gap-2 max-sm:w-full'

/**
 * The books ticked in select mode, by slug. Leaving it unticks them all. A box ticked in the server's page before the
 * scripts ran, or put back by the browser's Back button, stays ticked through hydration, so it is read from the page.
 */
export function usePickedBooks(selecting: boolean) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set())
  useEffect(() => {
    const ticked = selecting
      ? document.querySelectorAll<HTMLInputElement>(`input[name="book"][form="${BULK_FORM_ID}"]:checked`)
      : []
    setPicked(new Set(Array.from(ticked, (box) => box.value)))
  }, [selecting])
  return [picked, setPicked] as const
}

/** How long a sent action holds the next one back: longer than a download takes to start, or an answer to come. */
const HOLD_MS = 5000

/**
 * Lets one action through at a time. A second press would make the browser drop the first one's answer: a download would
 * lose its file with its hourly units spent, and any other action would report its books as already done. The hold ends
 * by itself, as the page isn't told when a download starts, and when the Back button brings the page back.
 */
function useOneAtATime(onDownload: () => void) {
  const holding = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [sent, setSent] = useState<'download' | 'other' | null>(null)
  useEffect(() => {
    const release = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      clearTimeout(holding.current)
      holding.current = undefined
      setSent(null)
    }
    window.addEventListener('pageshow', release)
    return () => {
      window.removeEventListener('pageshow', release)
      clearTimeout(holding.current)
    }
  }, [])
  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    if (holding.current !== undefined) {
      event.preventDefault()
      return
    }
    holding.current = setTimeout(() => {
      holding.current = undefined
      setSent(null)
    }, HOLD_MS)
    const { submitter } = event.nativeEvent
    const download = submitter instanceof HTMLButtonElement && submitter.value === 'download'
    setSent(download ? 'download' : 'other')
    if (download) onDownload()
  }
  return { sent, onSubmit }
}

/**
 * The library's select mode bar: what to do with the ticked books. It is a plain form, so it works before the page's
 * scripts run, or without them; with them it counts the ticked books and holds its buttons back until there is one.
 */
export function BulkBar({
  shelves,
  picked,
  back,
  onAll,
  onDownload,
}: {
  /** The shelves the reader fills themselves; smart ones fill themselves. */
  shelves: readonly { id: string; name: string }[]
  /** How many of the books shown are ticked. */
  picked: number
  /** The page's search, which the server sends the reader back to. */
  back: string
  onAll: () => void
  /** Called when a download is sent, which leaves the page where it is. */
  onDownload: () => void
}) {
  const { t, i18n } = useLingui()
  const mounted = useMounted()
  const { sent, onSubmit } = useOneAtATime(onDownload)
  const selected = formatCount(i18n.locale, picked)
  const tooMany = picked > MAX_BULK_BOOKS
  const held = mounted && (picked === 0 || tooMany)
  const action = { name: 'intent', disabled: held, 'aria-disabled': sent !== null || undefined, className: ACTION }
  let status = t`${selected} selected`
  if (tooMany) status = t`${selected} selected. Choose ${MAX_BULK_BOOKS} at most.`
  else if (sent === 'download') status = t`${selected} selected. Preparing a ZIP of your own books and articles…`
  return (
    <form
      id={BULK_FORM_ID}
      onSubmit={onSubmit}
      method="post"
      action="/account/library/bulk"
      aria-label={t`Selected books`}
      data-testid="library-bulk-bar"
      className="sticky z-20 mt-10 flex max-h-[50dvh] flex-wrap items-center gap-x-5 gap-y-2 overflow-y-auto rounded-[18px] border border-line bg-surface p-3 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.45)]"
      style={{ bottom: 'calc(var(--player-h) + 12px)' }}
    >
      {/** The form's first button, which Enter on a checkbox presses without JavaScript. It names no action. */}
      <button type="submit" hidden />
      <input type="hidden" name="back" value={back} />
      {mounted && (
        <div className={GROUP}>
          <p aria-live="polite" className="text-[14px] font-semibold text-ink tabular" data-testid="library-bulk-count">
            {status}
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
          <Button variant="secondary" {...action} value="shelve" data-testid="library-bulk-shelve">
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
        <Button variant="secondary" {...action} value="status" data-testid="library-bulk-status">
          <Trans>Set status</Trans>
        </Button>
      </div>
      <Button variant="secondary" {...action} value="download" data-testid="library-bulk-download">
        <Download className="size-4" aria-hidden />
        <Trans>Download EPUBs</Trans>
      </Button>
      <div className={GROUP}>
        <Button variant="danger" {...action} value="remove" data-testid="library-bulk-remove">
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
