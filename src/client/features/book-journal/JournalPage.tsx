import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { NotebookText } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { AccountPage, Button, DateTime, Section } from '~/client/features/account/ui'
import type { JournalEntryView, JournalPageState } from '~/shared/book-journal/contract'
import { BOOK_NOTE_MAX, ENTRY_MAX } from '~/shared/book-journal/limits'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { codePointCount } from '~/shared/lib/code-point-count'
import { dayLabel } from './day-label'

type AllData = Extract<JournalPageState, { kind: 'all' }>
type BookData = Extract<JournalPageState, { kind: 'book' }>

const PAGE = '/account/journal'

const fieldClass =
  'w-full rounded-xl border border-line bg-page px-4 text-[16px] text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15'
const labelClass = 'block text-[14px] font-medium text-ink'

export function JournalPage({ state, notices }: { state: AllData | BookData; notices: ReactNode }) {
  return state.kind === 'book' ? (
    <BookJournalPage key={state.book.slug} {...state} notices={notices} />
  ) : (
    <JournalBooks books={state.books} zone={state.zone} notices={notices} />
  )
}

function JournalBooks({ books, zone, notices }: Omit<AllData, 'kind'> & { notices: ReactNode }) {
  const { t } = useLingui()
  return (
    <AccountPage
      eyebrow={t`Account`}
      title={t`Journal`}
      titleTestId="journal-title"
      lead={t`Your notes on each book and a dated journal as you read. Private to your account.`}
    >
      {notices}
      <Section id="books" title={t`Your books`}>
        {books.length === 0 ? (
          <p className="text-[14.5px] text-muted" data-testid="journal-empty">
            <Trans>No journal yet. Open a book’s page to write about it.</Trans>
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {books.map((book) => (
              <li
                key={book.slug}
                className="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
                data-testid="journal-book"
                data-key={book.slug}
              >
                <NotebookText className="mt-0.5 size-5 shrink-0 text-subtle" aria-hidden />
                <div className="min-w-0 flex-1 text-[14.5px]">
                  <Link
                    to={PAGE}
                    search={{ book: book.slug }}
                    className="font-medium text-ink transition hover:text-accent"
                  >
                    {book.title}
                  </Link>
                  <p className="text-muted">
                    {book.author && `${book.author} · `}
                    {book.hasNote ? (
                      <Trans>
                        <Plural value={book.entries} one="# entry" other="# entries" /> · Book note · changed{' '}
                        <DateTime iso={book.updatedAt} timeZone={zone} />
                      </Trans>
                    ) : (
                      <Trans>
                        <Plural value={book.entries} one="# entry" other="# entries" /> · changed{' '}
                        <DateTime iso={book.updatedAt} timeZone={zone} />
                      </Trans>
                    )}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </AccountPage>
  )
}

function BookJournalPage({
  book,
  note,
  entries,
  today,
  latest,
  notices,
}: Omit<BookData, 'kind'> & { notices: ReactNode }) {
  const { t } = useLingui()
  return (
    <AccountPage
      eyebrow={t`Journal`}
      title={book.title}
      titleTestId="journal-book-title"
      lead={book.author || undefined}
    >
      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[14.5px]">
        <Link to={PAGE} className="font-medium text-accent underline-offset-2 hover:underline">
          <Trans>All books</Trans>
        </Link>
        {book.href && (
          <AppLink
            href={book.href}
            className="font-medium text-accent underline-offset-2 hover:underline"
            data-testid="journal-book-link"
          >
            <Trans>Back to the book</Trans>
          </AppLink>
        )}
      </div>
      {notices}
      {book.removed && (
        <p className="mt-6 max-w-[60ch] text-[14.5px] text-muted" data-testid="journal-removed">
          <Trans>
            This book is no longer in the library. Its journal is kept: you can change or delete what’s here, but not
            add to it.
          </Trans>
        </p>
      )}
      {(!book.removed || note) && <NoteForm slug={book.slug} note={note?.text ?? ''} />}
      {!book.removed && (
        <Section id="new-entry" title={t`New entry`}>
          <form method="post" action={PAGE} className="grid gap-4">
            <input type="hidden" name="intent" value="add-entry" />
            <input type="hidden" name="book" value={book.slug} />
            <DayField defaultValue={today} max={latest} testId="journal-entry-day" />
            <EntryText testId="journal-entry-input" />
            <div>
              <Button data-testid="journal-entry-add">
                <Trans>Add entry</Trans>
              </Button>
            </div>
          </form>
        </Section>
      )}
      <Entries slug={book.slug} entries={entries} latest={latest} />
    </AccountPage>
  )
}

function NoteForm({ slug, note }: { slug: string; note: string }) {
  const { t, i18n } = useLingui()
  const locale = intlLocale(i18n.locale)
  const [length, setLength] = useState(() => codePointCount(note))
  const id = useId()
  const written = length.toLocaleString(locale)
  const max = BOOK_NOTE_MAX.toLocaleString(locale)
  return (
    <Section id="book-note" title={t`Book note`}>
      <form method="post" action={PAGE} className="grid gap-3">
        <input type="hidden" name="intent" value="save-note" />
        <input type="hidden" name="book" value={slug} />
        <label htmlFor={`${id}-note`} className={labelClass}>
          <Trans>Your notes on the book as a whole</Trans>
        </label>
        <textarea
          id={`${id}-note`}
          name="text"
          rows={6}
          defaultValue={note}
          maxLength={BOOK_NOTE_MAX}
          onChange={(event) => setLength(codePointCount(event.currentTarget.value))}
          aria-describedby={`${id}-count ${id}-hint`}
          data-testid="journal-note-input"
          className={`${fieldClass} py-3 leading-relaxed`}
        />
        <p id={`${id}-count`} className="text-[13px] text-subtle" data-testid="journal-note-count">
          <Trans>
            {written} / {max} characters
          </Trans>
        </p>
        <p id={`${id}-hint`} className="text-[13px] text-subtle">
          <Trans>Save it empty to delete it.</Trans>
        </p>
        <div>
          <Button data-testid="journal-note-save">
            <Trans>Save note</Trans>
          </Button>
        </div>
      </form>
    </Section>
  )
}

function DayField({
  defaultValue,
  max,
  testId,
  entryId,
}: {
  defaultValue: string
  max: string
  testId: string
  entryId?: string
}) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        <Trans>Day</Trans>
      </label>
      <input
        id={id}
        type="date"
        name="day"
        defaultValue={defaultValue}
        max={max}
        data-testid={testId}
        data-key={entryId}
        className={`${fieldClass} mt-2 h-12 max-w-[220px]`}
      />
    </div>
  )
}

function EntryText({
  defaultValue = '',
  testId,
  entryId,
}: {
  defaultValue?: string
  testId: string
  entryId?: string
}) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        <Trans>Entry</Trans>
      </label>
      <textarea
        id={id}
        name="text"
        rows={4}
        required
        defaultValue={defaultValue}
        maxLength={ENTRY_MAX}
        data-testid={testId}
        data-key={entryId}
        className={`${fieldClass} mt-2 py-3 leading-relaxed`}
      />
    </div>
  )
}

/** The entries, newest day first, under a heading for each day. */
function Entries({ slug, entries, latest }: { slug: string; entries: JournalEntryView[]; latest: string }) {
  const { t, i18n } = useLingui()
  const days: { day: string; entries: JournalEntryView[] }[] = []
  for (const entry of entries) {
    const last = days.at(-1)
    if (last?.day === entry.day) last.entries.push(entry)
    else days.push({ day: entry.day, entries: [entry] })
  }
  return (
    <Section id="entries" title={t`Entries`}>
      {days.length === 0 ? (
        <p className="text-[14.5px] text-muted" data-testid="journal-entries-empty">
          <Trans>No entries yet.</Trans>
        </p>
      ) : (
        <div className="grid gap-8">
          {days.map(({ day, entries: onDay }) => (
            <section key={day} aria-labelledby={`day-${day}`}>
              <h3 id={`day-${day}`} className="text-[14px] font-semibold text-muted">
                {dayLabel(day, i18n.locale)}
              </h3>
              <ul className="mt-2 divide-y divide-line">
                {onDay.map((entry) => (
                  <Entry key={entry.id} slug={slug} entry={entry} latest={latest} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Section>
  )
}

function Entry({ slug, entry, latest }: { slug: string; entry: JournalEntryView; latest: string }) {
  const { i18n } = useLingui()
  /** Each entry's controls name its day, so a screen reader's list of buttons tells them apart. */
  const day = dayLabel(entry.day, i18n.locale)
  const { question } = entry
  return (
    <li className="py-4 first:pt-2 last:pb-0" data-testid="journal-entry" data-key={entry.id}>
      {entry.source === 'ask' && (
        <>
          <p className="text-[12.5px] font-semibold tracking-wide text-accent uppercase">
            <Trans>From Ask</Trans>
          </p>
          {entry.question && (
            <p className="mt-1 text-[14px] text-muted [overflow-wrap:anywhere]" data-testid="journal-entry-question">
              <Trans>Asked: {question}</Trans>
            </p>
          )}
        </>
      )}
      <p
        className="mt-1 text-[15px] leading-relaxed whitespace-pre-line text-ink [overflow-wrap:anywhere]"
        data-testid="journal-entry-text"
      >
        {entry.text}
      </p>
      <details className="mt-2">
        <summary
          data-testid="journal-entry-edit"
          data-key={entry.id}
          className="inline-flex min-h-9 cursor-pointer list-none items-center rounded-full px-3 text-[13px] font-medium text-accent transition hover:bg-accent/10 [&::-webkit-details-marker]:hidden"
        >
          <Trans>
            Edit<span className="sr-only"> the entry of {day}</span>
          </Trans>
        </summary>
        <form method="post" action={PAGE} className="mt-3 grid gap-4">
          <input type="hidden" name="intent" value="edit-entry" />
          <input type="hidden" name="book" value={slug} />
          <input type="hidden" name="id" value={entry.id} />
          <DayField defaultValue={entry.day} max={latest} testId="journal-entry-edit-day" entryId={entry.id} />
          <EntryText defaultValue={entry.text} testId="journal-entry-edit-input" entryId={entry.id} />
          <div>
            <Button variant="secondary" data-testid="journal-entry-save">
              <Trans>
                Save<span className="sr-only"> the entry of {day}</span>
              </Trans>
            </Button>
          </div>
        </form>
        <form method="post" action={PAGE} className="mt-3">
          <input type="hidden" name="intent" value="delete-entry" />
          <input type="hidden" name="book" value={slug} />
          <input type="hidden" name="id" value={entry.id} />
          <Button variant="danger" data-testid="journal-entry-delete">
            <Trans>
              Delete<span className="sr-only"> the</span> entry<span className="sr-only"> of {day}</span>
            </Trans>
          </Button>
        </form>
      </details>
    </li>
  )
}
