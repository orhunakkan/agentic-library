import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { SOURCE_LOCALE } from '~/shared/i18n/locales'
import { canonicalLinks, SITE_NAME } from '~/shared/lib/site'
import { PageFrame } from './PageFrame'

export const legalLink = 'font-medium text-accent underline-offset-2 hover:underline'

/** A legal page's head: the title and description for the tab, search results and link previews, and its canonical. */
export const legalHead = (title: string, path: string, description: string, origin: string | undefined) => ({
  meta: [
    { title: `${title} | ${SITE_NAME}` },
    { name: 'description', content: description },
    { property: 'og:title', content: `${title} | ${SITE_NAME}` },
    { property: 'og:description', content: description },
  ],
  links: canonicalLinks(origin, path),
})

/**
 * A legal page: its title, date and, on a page in another language, a note that the page is in English, are in the
 * page's language; its lead and body stay English, marked as such for screen readers, since the English text is the
 * one that counts until the site's owner has reviewed a translation.
 */
export function LegalPage({
  title,
  titleTestId,
  lead,
  updated,
  children,
}: {
  title: string
  titleTestId: string
  lead: ReactNode
  /** When the page last changed, shown after the lead; left out on a page with no date, such as Credits. */
  updated?: string
  children: ReactNode
}) {
  const { i18n } = useLingui()
  return (
    <PageFrame
      eyebrow={SITE_NAME}
      title={title}
      titleTestId={titleTestId}
      lead={
        <>
          {i18n.locale !== SOURCE_LOCALE && (
            <span className="mb-2 block text-ink" data-testid="legal-english-note">
              <Trans>This page is in English, which is the version that counts.</Trans>
            </span>
          )}
          <span lang="en">{lead}</span>
          {updated && (
            <>
              {' '}
              <Trans>
                Last updated <time dateTime={updated}>{updatedDate(i18n.locale, updated)}</time>.
              </Trans>
            </>
          )}
        </>
      }
    >
      <div lang="en">{children}</div>
    </PageFrame>
  )
}

/** The day a legal page last changed, a `YYYY-MM-DD` day, in the page's locale. */
const updatedDate = (locale: string, day: string) =>
  new Intl.DateTimeFormat(intlLocale(locale), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`))

export function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="mt-10">
      <h2 id={id} className="font-display text-[22px] font-bold tracking-[-0.02em] text-ink">
        {title}
      </h2>
      <div className="mt-3 space-y-3 text-[16px] leading-relaxed text-ink">{children}</div>
    </section>
  )
}
