import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useId } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { Button } from '~/client/features/account/ui'
import { cn } from '~/client/lib/cn'
import { privateBookHref } from '~/shared/content/book-slug'
import type { DetailsOffer } from '~/shared/content/details-offer'
import { seriesNumberText } from '~/shared/import/series'
import { SITE_NAMES } from './lookup-problems'
import { filledList } from './page-notices'

/** How much of a match's description is shown: enough to know the book by. */
const OPENING_CHARS = 300

/** The start of a text, cut between words. */
function opening(text: string): string {
  if (text.length <= OPENING_CHARS) return text
  const head = text.slice(0, OPENING_CHARS)
  return `${head.replace(/\s+\S*$/, '').trimEnd()}…`
}

function seriesMessage({ name, number }: NonNullable<DetailsOffer['series']>): MessageDescriptor | string {
  if (number === null) return name
  const place = seriesNumberText(number)
  return msg`${name}, book ${place}`
}

/**
 * A match found by a book's title and author, for the reader to say whether it is their book: what the site has, what
 * it would add, and the two answers as plain form posts, so they work without JavaScript. Nothing is loaded from the
 * site. On My books, `listed`, it also names the book it is for, and the answers come back there.
 */
export function OfferCard({ offer, listed = false }: { offer: DetailsOffer; listed?: boolean }) {
  const { t, i18n } = useLingui()
  const id = useId()
  const { book, cover } = offer
  const bookTitle = book.title
  const site = t(SITE_NAMES[offer.source])
  const adds = filledList(offer.adds, i18n)
  const series = offer.series && seriesMessage(offer.series)
  const answer = (intent: 'use-offer' | 'dismiss-offer') => (
    <>
      <input type="hidden" name="intent" value={intent} />
      {listed && <input type="hidden" name="from" value="books" />}
    </>
  )
  const Heading = listed ? 'h3' : 'h2'
  return (
    <section
      aria-labelledby={listed ? `${id}-book ${id}-title` : `${id}-title`}
      data-testid="details-offer"
      data-key={book.id}
      className={cn('flex flex-wrap gap-5', !listed && 'mt-8 rounded-[22px] border border-line bg-surface p-5 md:p-6')}
    >
      {cover && (
        <img
          src={cover.src}
          alt=""
          width={cover.width}
          height={cover.height}
          loading="lazy"
          className="h-fit w-20 shrink-0 rounded-md bg-panel"
        />
      )}
      <div className="min-w-0 flex-[1_1_240px]">
        {listed && (
          <p id={`${id}-book`} className="mb-1 text-[14px] break-words text-muted">
            <AppLink
              href={privateBookHref(book.id)}
              preload={false}
              data-testid="details-offer-book"
              data-key={book.id}
              className="font-medium text-ink underline decoration-line underline-offset-4 transition hover:decoration-accent"
            >
              {book.title}
            </AppLink>
            {` · ${book.author}`}
          </p>
        )}
        <Heading id={`${id}-title`} className="font-display text-[18px] font-bold tracking-[-0.02em] text-ink">
          <Trans>Is this your book?</Trans>
        </Heading>
        <p className="mt-2 text-[15px] font-semibold break-words text-ink">{offer.title}</p>
        <p className="text-[14.5px] break-words text-muted">
          {[offer.author, offer.year].filter((part) => part !== null).join(' · ')}
        </p>
        {series && (
          <p className="text-[14.5px] break-words text-muted">{typeof series === 'string' ? series : t(series)}</p>
        )}
        {offer.description && (
          <p className="mt-2 max-w-[68ch] text-[14.5px] leading-relaxed break-words text-muted">
            {opening(offer.description)}
          </p>
        )}
        <p className="mt-2 text-[14.5px] text-ink">
          <Trans>It would add {adds}.</Trans>
        </p>
        <a
          href={offer.url}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="details-offer-link"
          className="inline-flex min-h-11 items-center text-[14.5px] font-medium text-ink underline decoration-line underline-offset-4 transition hover:decoration-accent"
        >
          <Trans>See it on {site}</Trans>
        </a>
        <div className="mt-2 flex flex-wrap gap-3">
          <form method="post" action={privateBookHref(book.id)}>
            {answer('use-offer')}
            <Button data-testid="details-offer-use">
              <Trans>
                Add these details<span className="sr-only"> to {bookTitle}</span>
              </Trans>
            </Button>
          </form>
          <form method="post" action={privateBookHref(book.id)}>
            {answer('dismiss-offer')}
            <Button variant="secondary" data-testid="details-offer-dismiss">
              <Trans>
                Not my book<span className="sr-only"> (for {bookTitle})</span>
              </Trans>
            </Button>
          </form>
        </div>
      </div>
    </section>
  )
}
