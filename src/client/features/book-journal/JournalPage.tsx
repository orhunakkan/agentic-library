import { Link } from '@tanstack/react-router'
import { NotebookText } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { AccountPage, Button, DateTime, Section } from '~/client/features/account/ui'
import type { JournalEntryView, JournalPageState } from '~/shared/book-journal/contract'
import { BOOK_NOTE_MAX, ENTRY_MAX } from '~/shared/book-journal/limits'
import { codePointCount } from '~/shared/lib/code-point-count'

type AllData = Extract<JournalPageState, { kind: 'all' }>
type BookData = Extract<JournalPageState, { kind: 'book' }>

const PAGE = '/account/journal'

const fieldClass =
  'w-full rounded-xl border border-line bg-page px-4 text-[16px] text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15'
const labelClass = 'block text-[14px] font-medium text-ink'

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** A day as a heading reads it, such as "Thursday 3 December 2026": a calendar date, so the same in every zone. */
const dayLabel = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })

/** The day after `day`, the latest an entry can be about. */
const dayAfter = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

export function JournalPage({ state, notices }: { state: AllData | BookData; notices: ReactNode }) {
  return state.kind === 'book' ? (
    <BookJournalPage key={state.book.slug} {...state} notices={notices} />
  ) : (
    <JournalBooks books={state.books} zone={state.zone} notices={notices} />
  )
}

function JournalBooks({ books, zone, notices }: Omit<AllData, 'kind'> & { notices: ReactNode }) {
  return (
    <AccountPage
      eyebrow="Account"
      title="Journal"
      titleTestId="journal-title"
      lead="Your notes on each book and a dated journal as you read. Private to your account."
    >
      {notices}
      <Section id="books" title="Your books">
        {books.length === 0 ? (
          <p className="text-[14.5px] text-muted" data-testid="journal-empty">
            No journal yet. Open a book’s page to write about it.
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
                    {count(book.entries, 'entry', 'entries')}
                    {book.hasNote && ' · Book note'} · changed <DateTime iso={book.updatedAt} timeZone={zone} />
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

function BookJournalPage({ book, note, entries, today, notices }: Omit<BookData, 'kind'> & { notices: ReactNode }) {
  const latest = dayAfter(today)
  return (
    <AccountPage eyebrow="Journal" title={book.title} titleTestId="journal-book-title" lead={book.author || undefined}>
      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[14.5px]">
        <Link to={PAGE} className="font-medium text-accent underline-offset-2 hover:underline">
          All books
        </Link>
        {book.href && (
          <AppLink
            href={book.href}
            className="font-medium text-accent underline-offset-2 hover:underline"
            data-testid="journal-book-link"
          >
            Back to the book
          </AppLink>
        )}
      </div>
      {notices}
      {book.removed && (
        <p className="mt-6 max-w-[60ch] text-[14.5px] text-muted" data-testid="journal-removed">
          This book is no longer in the library. Its journal is kept: you can change or delete what’s here, but not add
          to it.
        </p>
      )}
      {(!book.removed || note) && <NoteForm slug={book.slug} note={note?.text ?? ''} />}
      {!book.removed && (
        <Section id="new-entry" title="New entry">
          <form method="post" action={PAGE} className="grid gap-4">
            <input type="hidden" name="intent" value="add-entry" />
            <input type="hidden" name="book" value={book.slug} />
            <DayField defaultValue={today} max={latest} testId="journal-entry-day" />
            <EntryText testId="journal-entry-input" />
            <div>
              <Button data-testid="journal-entry-add">Add entry</Button>
            </div>
          </form>
        </Section>
      )}
      <Entries slug={book.slug} entries={entries} latest={latest} />
    </AccountPage>
  )
}

function NoteForm({ slug, note }: { slug: string; note: string }) {
  const [length, setLength] = useState(() => codePointCount(note))
  const id = useId()
  return (
    <Section id="book-note" title="Book note">
      <form method="post" action={PAGE} className="grid gap-3">
        <input type="hidden" name="intent" value="save-note" />
        <input type="hidden" name="book" value={slug} />
        <label htmlFor={`${id}-note`} className={labelClass}>
          Your notes on the book as a whole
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
          {length.toLocaleString('en-US')} / {BOOK_NOTE_MAX.toLocaleString('en-US')} characters
        </p>
        <p id={`${id}-hint`} className="text-[13px] text-subtle">
          Save it empty to delete it.
        </p>
        <div>
          <Button data-testid="journal-note-save">Save note</Button>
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
        Day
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
        Entry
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
  const days: { day: string; entries: JournalEntryView[] }[] = []
  for (const entry of entries) {
    const last = days.at(-1)
    if (last?.day === entry.day) last.entries.push(entry)
    else days.push({ day: entry.day, entries: [entry] })
  }
  return (
    <Section id="entries" title="Entries">
      {days.length === 0 ? (
        <p className="text-[14.5px] text-muted" data-testid="journal-entries-empty">
          No entries yet.
        </p>
      ) : (
        <div className="grid gap-8">
          {days.map(({ day, entries: onDay }) => (
            <section key={day} aria-label={dayLabel(day)}>
              <h3 className="text-[14px] font-semibold text-muted">{dayLabel(day)}</h3>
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
  return (
    <li className="py-4 first:pt-2 last:pb-0" data-testid="journal-entry" data-key={entry.id}>
      {entry.source === 'ask' && (
        <>
          <p className="text-[12.5px] font-semibold tracking-wide text-accent uppercase">From Ask</p>
          {entry.question && (
            <p className="mt-1 text-[14px] text-muted [overflow-wrap:anywhere]" data-testid="journal-entry-question">
              Asked: {entry.question}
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
          Edit<span className="sr-only"> this entry</span>
        </summary>
        <form method="post" action={PAGE} className="mt-3 grid gap-4">
          <input type="hidden" name="intent" value="edit-entry" />
          <input type="hidden" name="book" value={slug} />
          <input type="hidden" name="id" value={entry.id} />
          <DayField defaultValue={entry.day} max={latest} testId="journal-entry-edit-day" entryId={entry.id} />
          <EntryText defaultValue={entry.text} testId="journal-entry-edit-input" entryId={entry.id} />
          <div>
            <Button variant="secondary" data-testid="journal-entry-save">
              Save
            </Button>
          </div>
        </form>
        <form method="post" action={PAGE} className="mt-3">
          <input type="hidden" name="intent" value="delete-entry" />
          <input type="hidden" name="book" value={slug} />
          <input type="hidden" name="id" value={entry.id} />
          <Button variant="danger" data-testid="journal-entry-delete">
            Delete entry
          </Button>
        </form>
      </details>
    </li>
  )
}
