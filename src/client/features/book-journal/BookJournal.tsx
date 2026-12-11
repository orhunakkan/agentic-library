import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { useId } from 'react'
import { cn } from '~/client/lib/cn'
import type { JournalSummaryState } from '~/shared/book-journal/contract'
import { ENTRY_MAX } from '~/shared/book-journal/limits'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { dayLabel } from './day-label'

const PAGE = '/account/journal'

const linkClass = 'font-medium text-accent underline-offset-2 hover:underline'

/**
 * "Your journal" on a book's page, signed in only: the start of the reader's note on the book, their newest entries,
 * a link to the whole journal and a short form for a new entry, which posts to the Journal page and works without
 * JavaScript.
 */
export function BookJournal({
  slug,
  journal,
  className,
}: {
  slug: string
  journal: JournalSummaryState
  className?: string
}) {
  const { t, i18n } = useLingui()
  const locale = intlLocale(i18n.locale)
  const id = useId()
  const fromAsk = (question: string | null) => (question ? t`From Ask: ${question}` : t`From Ask`)
  if (journal.state === 'hidden') return null
  const titleId = `${id}-title`
  return (
    <section aria-labelledby={titleId} className={cn('min-w-0', className)} data-testid="book-journal">
      <div className="flex items-center gap-4">
        <h2 id={titleId} className="eyebrow text-ink">
          <Trans>Your journal</Trans>
        </h2>
        <span className="h-px flex-1 bg-line" aria-hidden />
      </div>
      {journal.state === 'unavailable' ? (
        <p className="mt-4 text-[14.5px] text-muted">
          <Trans>Your journal couldn’t be loaded. Try again later.</Trans>
        </p>
      ) : (
        <div className="mt-4 grid max-w-[68ch] gap-5 text-[15px]">
          {journal.note ? (
            <p
              className="leading-relaxed whitespace-pre-line text-body [overflow-wrap:anywhere]"
              data-testid="book-journal-note"
            >
              {journal.note}
            </p>
          ) : (
            <p>
              <Link to={PAGE} search={{ book: slug }} hash="book-note" className={linkClass}>
                <Trans>Add a note about this book</Trans>
              </Link>
            </p>
          )}
          {journal.entries.length > 0 && (
            <ul className="divide-y divide-line-soft">
              {journal.entries.map((entry) => (
                <li key={entry.id} className="py-3 first:pt-0" data-testid="book-journal-entry" data-key={entry.id}>
                  <p className="text-[13px] font-semibold text-muted">{dayLabel(entry.day, locale)}</p>
                  {entry.source === 'ask' && (
                    <p className="mt-1 text-[13.5px] text-muted [overflow-wrap:anywhere]">{fromAsk(entry.question)}</p>
                  )}
                  <p className="mt-1 line-clamp-4 leading-relaxed whitespace-pre-line text-body [overflow-wrap:anywhere]">
                    {entry.text}
                  </p>
                </li>
              ))}
            </ul>
          )}
          <p>
            <Link to={PAGE} search={{ book: slug }} className={linkClass}>
              <Plural value={journal.total} one="Open journal (# entry)" other="Open journal (# entries)" />
            </Link>
          </p>
          <form method="post" action={PAGE} className="grid gap-3">
            <input type="hidden" name="intent" value="add-entry" />
            <input type="hidden" name="book" value={slug} />
            <label htmlFor={`${id}-entry`} className="text-[14px] font-medium text-ink">
              <Trans>New entry</Trans>
            </label>
            <textarea
              id={`${id}-entry`}
              name="text"
              rows={3}
              required
              maxLength={ENTRY_MAX}
              className="w-full rounded-xl border border-line bg-page px-4 py-3 text-[16px] leading-relaxed text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15"
            />
            <div>
              <button
                type="submit"
                data-testid="book-journal-add"
                className="inline-flex h-11 items-center rounded-xl border border-line bg-surface px-5 text-[15px] font-semibold text-ink transition hover:border-accent-line hover:bg-panel"
              >
                <Trans>Add entry</Trans>
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  )
}
