import { Trans, useLingui } from '@lingui/react/macro'
import { BookOpen } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { placeFor, type RecentReading } from '~/client/features/reader/continue-reading'
import { placeLabel } from '~/client/features/reading-status/status-text'
import { onSynced } from '~/client/features/sync/engine'

export function StartOrContinue({
  slug,
  startHref,
  children,
}: {
  slug: string
  startHref: string
  children?: ReactNode
}) {
  const { t } = useLingui()
  const [place, setPlace] = useState<RecentReading | null>(null)
  useEffect(() => {
    const read = () => {
      const found = placeFor(slug)
      setPlace(found && found.href !== startHref ? found : null)
    }
    read()
    return onSynced((kinds) => {
      if (kinds.includes('reading')) read()
    })
  }, [slug, startHref])

  /** Where the reader is, in the page's language when the label is one Folio writes; else the chapter's title. */
  const placeName = (at: RecentReading) => {
    const known = at.label ? placeLabel(at.label) : null
    return known ? t(known) : (at.label ?? at.chapterTitle)
  }

  return (
    <>
      <div className="mt-7 flex flex-wrap gap-3">
        <AppLink
          href={place?.href ?? startHref}
          preload={false}
          data-testid="book-start-reading"
          className="inline-flex h-12 items-center gap-2 rounded-xl bg-accent-fill px-6 text-[15px] font-bold text-on-accent transition hover:-translate-y-0.5 active:scale-[.98]"
        >
          <BookOpen className="size-[18px]" aria-hidden />
          {place ? t`Continue reading` : t`Start reading`}
        </AppLink>
        {children}
      </div>
      {place && (
        <p className="mt-3 text-[14px] text-muted" data-testid="book-reading-place">
          {placeName(place)} ·{' '}
          <AppLink
            href={startHref}
            preload={false}
            data-testid="book-start-from-beginning"
            className="font-semibold text-ink underline decoration-line underline-offset-4 transition hover:decoration-accent"
          >
            <Trans>Start from the beginning</Trans>
          </AppLink>
        </p>
      )}
    </>
  )
}
