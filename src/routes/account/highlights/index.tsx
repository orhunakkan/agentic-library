import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { Download, Highlighter } from 'lucide-react'
import type { ReactNode } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { AccountPage, Button, DateTime, Notice, Section } from '~/client/features/account/ui'
import { HighlightFilters } from '~/client/features/highlights/HighlightFilters'
import { SWATCH } from '~/client/features/highlights/HighlightPopover'
import { cn } from '~/client/lib/cn'
import { getHighlightsPage } from '~/server/account-functions'
import { handleHighlightsForm } from '~/server/highlights/actions'
import { COLOR_NAMES } from '~/shared/highlights/colors'
import { type HighlightFilter, isFiltering, parseHighlightFilter } from '~/shared/highlights/filter'
import { groupByChapter, type HighlightView } from '~/shared/highlights/group'
import { SITE_NAME } from '~/shared/lib/site'

interface HighlightsSearch extends HighlightFilter {
  book?: string
  status?: 'deleted' | 'deleted-book'
  error?: 'missing' | 'invalid' | 'unavailable'
}

const ERRORS = ['missing', 'invalid', 'unavailable'] as const
const STATUSES = ['deleted', 'deleted-book'] as const

type HighlightsData = Awaited<ReturnType<typeof getHighlightsPage>>
type BookData = Pick<Extract<HighlightsData, { kind: 'book' }>, 'book' | 'highlights' | 'total'>
type AllData = Extract<HighlightsData, { kind: 'all' }>

const ERROR_TEXT: Record<NonNullable<HighlightsSearch['error']>, string> = {
  missing: 'That highlight wasn’t found. It may have been deleted already.',
  invalid: 'That request wasn’t understood. Try again.',
  unavailable: 'Something went wrong. Try again in a few minutes.',
}

export const Route = createFileRoute('/account/highlights/')({
  validateSearch: (search: Record<string, unknown>): HighlightsSearch => ({
    book: typeof search.book === 'string' && search.book ? search.book : undefined,
    status: STATUSES.find((s) => s === search.status),
    error: ERRORS.find((e) => e === search.error),
    ...parseHighlightFilter(search),
  }),
  beforeLoad: ({ context, search }) => {
    const next = search.book ? `/account/highlights?book=${search.book}` : '/account/highlights'
    if (!context.viewer) throw redirect({ to: '/login', search: { next } })
  },
  loaderDeps: ({ search: { book, q, color, noted } }) => ({ book, q, color, noted }),
  loader: ({ deps }) => getHighlightsPage({ data: deps }),
  head: () => ({ meta: [{ title: `Highlights | ${SITE_NAME}` }, { name: 'robots', content: 'noindex' }] }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request }) => handleHighlightsForm(request) } },
  component: HighlightsScreen,
})

function HighlightsScreen() {
  const page = Route.useLoaderData()
  const search = Route.useSearch()
  const { status, error } = search
  const filter = parseHighlightFilter(search)
  const notices = (
    <>
      {status === 'deleted' && (
        <Notice kind="success" data-testid="my-highlights-deleted">
          Highlight deleted.
        </Notice>
      )}
      {status === 'deleted-book' && (
        <Notice kind="success" data-testid="my-highlights-deleted-book">
          Deleted every highlight in this book.
        </Notice>
      )}
      {error && (
        <Notice kind="error" data-testid="my-highlights-error">
          {ERROR_TEXT[error]}
        </Notice>
      )}
    </>
  )

  return page.kind === 'book' ? (
    <BookHighlights
      key={page.book.slug}
      book={page.book}
      highlights={page.highlights}
      total={page.total}
      filter={filter}
      notices={notices}
    />
  ) : (
    <HighlightedBooks books={page.books} notices={notices} />
  )
}

function BookHighlights({
  book,
  highlights,
  total,
  filter,
  notices,
}: BookData & { filter: HighlightFilter; notices: ReactNode }) {
  const { chapters, missing } = groupByChapter(highlights)
  const filtering = isFiltering(filter)
  return (
    <AccountPage
      eyebrow="Highlights"
      title={book.title}
      titleTestId="highlights-book-title"
      lead={book.author || undefined}
    >
      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[14.5px]">
        <Link
          to="/account/highlights"
          className="font-medium text-accent underline-offset-2 hover:underline"
          data-testid="my-highlights-all-books"
        >
          All books
        </Link>
        {!book.removed && (
          <a
            href={`/account/highlights/export/${book.slug}`}
            download
            data-testid="my-highlights-export-book"
            className="inline-flex items-center gap-1.5 font-medium text-accent underline-offset-2 hover:underline"
          >
            <Download className="size-4" aria-hidden />
            Export as Markdown
          </a>
        )}
      </div>
      {notices}
      {total > 0 && <HighlightFilters filter={filter} book={book.slug} />}
      {filtering && total > 0 && (
        <p className="mt-4 text-[14px] text-subtle" aria-live="polite" data-testid="my-highlights-count">
          Showing {highlights.length.toLocaleString('en-US')} of {total.toLocaleString('en-US')}
        </p>
      )}
      {total === 0 && (
        <p className="mt-8 text-[14.5px] text-muted" data-testid="my-highlights-empty">
          No highlights in this book.
        </p>
      )}
      {total > 0 && highlights.length === 0 && <NoMatch book={book.slug} />}
      {chapters.map((chapter) => (
        <Section
          key={chapter.chapterIndex}
          id={`chapter-${chapter.chapterIndex + 1}`}
          title={`${chapter.chapterIndex + 1}. ${chapter.chapterTitle}`}
        >
          <HighlightList highlights={chapter.highlights} linked={!book.removed} filter={filter} />
        </Section>
      ))}
      {missing.length > 0 && (
        <Section id="missing" title="Passages no longer found">
          <HighlightList highlights={missing} linked={false} filter={filter} />
        </Section>
      )}
      {total > 0 && (
        <details className="mt-10 rounded-[22px] border border-line bg-surface p-5 md:p-6">
          <summary
            className="cursor-pointer text-[14.5px] font-semibold text-ink"
            data-testid="my-highlights-delete-all-open"
          >
            Delete all highlights in this book
          </summary>
          <p className="mt-3 text-[14.5px] text-muted" data-testid="my-highlights-delete-all-count">
            This deletes {total === 1 ? 'the highlight' : `all ${total.toLocaleString('en-US')} highlights`} and their
            notes. It can’t be undone.
          </p>
          <form method="post" action="/account/highlights" className="mt-4">
            <input type="hidden" name="intent" value="delete-book" />
            <input type="hidden" name="book" value={book.slug} />
            <Button variant="danger" data-testid="my-highlights-delete-all">
              Delete all highlights
            </Button>
          </form>
        </details>
      )}
    </AccountPage>
  )
}

function HighlightedBooks({ books, notices }: { books: AllData['books']; notices: ReactNode }) {
  return (
    <AccountPage
      eyebrow="Account"
      title="Highlights"
      titleTestId="highlights-title"
      lead="Everything you’ve highlighted, by book. Your highlights and notes are private to your account."
      nav
    >
      {books.length > 0 && (
        <div className="mt-5 text-[14.5px]">
          <a
            href="/account/highlights/export"
            download
            data-testid="my-highlights-export-all"
            className="inline-flex items-center gap-1.5 font-medium text-accent underline-offset-2 hover:underline"
          >
            <Download className="size-4" aria-hidden />
            Export all as Markdown
          </a>
        </div>
      )}
      {notices}
      <Section id="books" title="Your books">
        {books.length === 0 ? (
          <p className="text-[14.5px] text-muted" data-testid="my-highlights-empty">
            No highlights yet. Select text while reading to highlight it.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {books.map((book) => (
              <li
                key={book.slug}
                className="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
                data-testid="my-highlights-book"
                data-key={book.slug}
              >
                <Highlighter className="mt-0.5 size-5 shrink-0 text-subtle" aria-hidden />
                <div className="min-w-0 flex-1 text-[14.5px]">
                  {book.removed ? (
                    <p className="font-medium text-ink">{book.title}</p>
                  ) : (
                    <Link
                      to="/account/highlights"
                      search={{ book: book.slug }}
                      className="font-medium text-ink transition hover:text-accent"
                      data-testid="my-highlights-book-link"
                      data-key={book.slug}
                    >
                      {book.title}
                    </Link>
                  )}
                  <p className="text-muted" data-testid="my-highlights-book-counts" data-key={book.slug}>
                    {book.author && `${book.author} · `}
                    {count(book.highlights, 'highlight', 'highlights')} · {count(book.notes, 'note', 'notes')} · changed{' '}
                    <DateTime iso={book.updatedAt} />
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

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** Says no highlight matches the filter, with a link that clears it on `book`'s list, or on the main page. */
function NoMatch({ book }: { book?: string }) {
  return (
    <p className="mt-8 text-[14.5px] text-muted" data-testid="my-highlights-no-match">
      No highlights match.{' '}
      <Link
        to="/account/highlights"
        search={{ book }}
        className="font-medium text-accent underline-offset-2 hover:underline"
        data-testid="my-highlights-clear"
      >
        Clear filters
      </Link>
    </p>
  )
}

function HighlightList({
  highlights,
  linked,
  filter,
}: {
  highlights: HighlightView[]
  linked: boolean
  filter: HighlightFilter
}) {
  return (
    <ul className="divide-y divide-line">
      {highlights.map((highlight) => (
        <li
          key={highlight.id}
          className="flex gap-3 py-4 first:pt-0 last:pb-0"
          data-testid="my-highlights-item"
          data-key={highlight.id}
        >
          <span aria-hidden className={cn('w-1 shrink-0 rounded-full', SWATCH[highlight.color])} />
          <div className="min-w-0 flex-1 text-[14.5px]">
            <span className="sr-only">{COLOR_NAMES[highlight.color]} highlight: </span>
            <blockquote className="font-serif leading-relaxed whitespace-pre-line text-ink [overflow-wrap:anywhere]">
              {highlight.text}
            </blockquote>
            {highlight.note && (
              <p className="mt-2 leading-relaxed whitespace-pre-line text-muted [overflow-wrap:anywhere]">
                <span className="sr-only">Note: </span>
                {highlight.note}
              </p>
            )}
            {highlight.status === 'missing' && (
              <p className="mt-2 text-[13.5px] text-muted" data-testid="my-highlights-missing" data-key={highlight.id}>
                This passage changed or moved, so it can’t be shown on the page.
              </p>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-3">
              {linked && highlight.place && (
                <AppLink
                  href={highlight.place.href}
                  preload={false}
                  data-testid="my-highlights-place"
                  data-key={highlight.id}
                  className="inline-flex min-h-9 items-center rounded-full bg-accent/12 px-3 text-[13px] font-medium text-accent transition hover:bg-accent/20"
                >
                  {highlight.place.label}
                </AppLink>
              )}
              <form method="post" action="/account/highlights">
                <input type="hidden" name="intent" value="delete" />
                <input type="hidden" name="id" value={highlight.id} />
                {filter.q && <input type="hidden" name="q" value={filter.q} />}
                {filter.color && <input type="hidden" name="color" value={filter.color} />}
                {filter.noted && <input type="hidden" name="noted" value="1" />}
                <button
                  type="submit"
                  data-testid="my-highlights-delete"
                  data-key={highlight.id}
                  className="inline-flex min-h-9 items-center rounded-full px-3 text-[13px] text-red-700 transition hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40"
                >
                  Delete<span className="sr-only"> this highlight</span>
                </button>
              </form>
            </div>
          </div>
        </li>
      ))}
    </ul>
  )
}
