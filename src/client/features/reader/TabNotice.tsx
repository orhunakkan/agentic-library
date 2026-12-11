import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import type { CollectionState } from '~/client/lib/optimistic-collection'

export const TAB_MESSAGE = 'px-2 py-4 text-[14px] leading-relaxed text-r-muted'

/** The line atop a list read offline, whose changes wait in this browser until the connection is back. */
export function SavedLaterNote({ name }: { name: 'bookmarks' | 'highlights' }) {
  return (
    <p data-testid={`${name}-saved-later`} className="px-1 text-[13px] leading-relaxed text-r-muted">
      <Trans>Offline. Changes are saved when you’re back online.</Trans>
    </p>
  )
}

export function TabNotice({
  name,
  state,
  offline,
  signInText,
  next,
  onRetry,
}: {
  name: 'bookmarks' | 'highlights'
  state: CollectionState
  offline: boolean
  signInText: string
  next: string
  onRetry: () => void
}) {
  const { t } = useLingui()
  const bookmarks = name === 'bookmarks'
  if (offline)
    return (
      <p data-testid={`${name}-offline`} className={TAB_MESSAGE}>
        {bookmarks ? t`Bookmarks show here when you’re back online.` : t`Highlights show here when you’re back online.`}
      </p>
    )
  if (state === 'signed_out') {
    return (
      <div className="space-y-3 px-2 py-4 text-[14px] leading-relaxed">
        <p>{signInText}</p>
        <Link
          to="/login"
          data-testid={`${name}-sign-in`}
          search={{ next }}
          className="inline-flex h-11 items-center rounded-xl bg-r-accent px-5 text-[14.5px] font-semibold text-r-paper transition hover:brightness-105"
        >
          {t`Sign in`}
        </Link>
      </div>
    )
  }
  if (state === 'loading')
    return (
      <p data-testid={`${name}-loading`} className={TAB_MESSAGE}>
        {bookmarks ? t`Loading your bookmarks…` : t`Loading your highlights…`}
      </p>
    )
  if (state === 'unavailable') {
    return (
      <div className="space-y-3 px-2 py-4 text-[14px]">
        <p data-testid={`${name}-error`}>
          {bookmarks ? t`Your bookmarks couldn’t be loaded.` : t`Your highlights couldn’t be loaded.`}
        </p>
        <button
          type="button"
          data-testid={`${name}-retry`}
          onClick={onRetry}
          className="inline-flex h-10 items-center rounded-full border border-r-line px-4 text-[13.5px] font-medium transition hover:border-r-accent/60"
        >
          {t`Retry`}
        </button>
      </div>
    )
  }
  return null
}
