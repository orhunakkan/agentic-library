import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { Highlighter, ImageDown, Send } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { useToast } from '~/client/components/Toast'
import { FAILED_MESSAGE, INVALID_MESSAGE } from '~/client/features/account/account-messages'
import { AccountPage, Button, DateTime, Notice, Section } from '~/client/features/account/ui'
import { HIGHLIGHT_OF } from '~/client/features/highlights/color-names'
import { ExportForm } from '~/client/features/highlights/ExportForm'
import { HighlightFilters } from '~/client/features/highlights/HighlightFilters'
import { SWATCH } from '~/client/features/highlights/HighlightPopover'
import { placeLabel, TAG_ERROR_MESSAGE } from '~/client/features/highlights/highlight-text'
import { browserShareDeps, highlightImageHref, shareHighlightImage } from '~/client/features/highlights/share-image'
import { OrganiseLink } from '~/client/features/organise/OrganiseLinks'
import { cn } from '~/client/lib/cn'
import { getHighlightsPage } from '~/server/account-functions'
import { handleHighlightsForm } from '~/server/highlights/actions'
import type { HighlightColor } from '~/shared/highlights/colors'
import { type HighlightFilter, isFiltering, parseHighlightFilter } from '~/shared/highlights/filter'
import { groupByChapter, type HighlightView } from '~/shared/highlights/group'
import { MAX_SEARCH_HITS } from '~/shared/highlights/limits'
import type { HighlightStyle } from '~/shared/highlights/styles'
import { pageI18n } from '~/shared/i18n/catalogs'
import { formatNumber } from '~/shared/i18n/intl-format'
import { SITE_NAME } from '~/shared/lib/site'

const ERRORS = ['missing', 'invalid', 'unavailable', 'tags'] as const
const STATUSES = ['deleted', 'deleted-book', 'tagged'] as const

interface HighlightsSearch extends HighlightFilter {
  book?: string
  status?: (typeof STATUSES)[number]
  error?: (typeof ERRORS)[number]
}

type HighlightsData = Awaited<ReturnType<typeof getHighlightsPage>>
type BookData = Pick<Extract<HighlightsData, { kind: 'book' }>, 'book' | 'highlights' | 'total' | 'tags' | 'tagsInUse'>
type AllData = Extract<HighlightsData, { kind: 'all' }>
type SearchData = Extract<HighlightsData, { kind: 'search' }>

const ERROR_MESSAGES: Record<NonNullable<HighlightsSearch['error']>, MessageDescriptor> = {
  missing: msg`That highlight wasn’t found. It may have been deleted already.`,
  invalid: INVALID_MESSAGE,
  unavailable: FAILED_MESSAGE,
  tags: TAG_ERROR_MESSAGE,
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
  loaderDeps: ({ search: { book, q, color, noted, tag } }) => ({ book, q, color, noted, tag }),
  loader: ({ deps }) => getHighlightsPage({ data: deps }),
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`Highlights`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request }) => handleHighlightsForm(request) } },
  component: HighlightsScreen,
})

function HighlightsScreen() {
  const { t } = useLingui()
  const page = Route.useLoaderData()
  const search = Route.useSearch()
  const { status, error } = search
  const filter = parseHighlightFilter(search)
  const notices = (
    <>
      {status === 'deleted' && (
        <Notice kind="success" data-testid="my-highlights-deleted">
          <Trans>Highlight deleted.</Trans>
        </Notice>
      )}
      {status === 'tagged' && (
        <Notice kind="success" data-testid="my-highlights-tagged">
          <Trans>Tags saved.</Trans>
        </Notice>
      )}
      {status === 'deleted-book' && (
        <Notice kind="success" data-testid="my-highlights-deleted-book">
          <Trans>Deleted every highlight in this book.</Trans>
        </Notice>
      )}
      {error && (
        <Notice kind="error" data-testid="my-highlights-error">
          {t(ERROR_MESSAGES[error])}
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
      tags={page.tags}
      tagsInUse={page.tagsInUse}
      filter={filter}
      notices={notices}
    />
  ) : (
    <MainPage page={page} filter={filter} notices={notices} />
  )
}

function BookHighlights({
  book,
  highlights,
  total,
  tags,
  tagsInUse,
  filter,
  notices,
}: BookData & { filter: HighlightFilter; notices: ReactNode }) {
  const { t, i18n } = useLingui()
  const { chapters, missing } = groupByChapter(highlights)
  const filtering = isFiltering(filter)
  const tagList = useId()
  const shown = formatNumber(i18n.locale, highlights.length)
  const all = formatNumber(i18n.locale, total)
  return (
    <AccountPage
      eyebrow={t`Highlights`}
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
          <Trans>All books</Trans>
        </Link>
      </div>
      {!book.removed && (
        <ExportForm
          action={`/account/highlights/export/${book.slug}`}
          label={t`Export this book’s highlights`}
          data-testid="my-highlights-export-book"
        />
      )}
      {notices}
      {total > 0 && <HighlightFilters filter={filter} book={book.slug} tags={tags} />}
      <datalist id={tagList}>
        {tagsInUse.map((tag) => (
          <option key={tag} value={tag} />
        ))}
      </datalist>
      {filtering && total > 0 && (
        <p className="mt-4 text-[14px] text-subtle" aria-live="polite" data-testid="my-highlights-count">
          <Trans>
            Showing {shown} of {all}
          </Trans>
        </p>
      )}
      {total === 0 && (
        <p className="mt-8 text-[14.5px] text-muted" data-testid="my-highlights-empty">
          <Trans>No highlights in this book.</Trans>
        </p>
      )}
      {total > 0 && highlights.length === 0 && <NoMatch book={book.slug} />}
      {chapters.map((chapter) => (
        <Section
          key={chapter.chapterIndex}
          id={`chapter-${chapter.chapterIndex + 1}`}
          title={`${chapter.chapterIndex + 1}. ${chapter.chapterTitle}`}
        >
          <HighlightList
            highlights={chapter.highlights}
            title={book.title}
            linked={!book.removed}
            filter={filter}
            tagList={tagList}
          />
        </Section>
      ))}
      {missing.length > 0 && (
        <Section id="missing" title={t`Passages no longer found`}>
          <HighlightList highlights={missing} title={book.title} linked={false} filter={filter} tagList={tagList} />
        </Section>
      )}
      {total > 0 && <DeleteBookHighlights slug={book.slug} total={total} />}
    </AccountPage>
  )
}

function DeleteBookHighlights({ slug, total }: { slug: string; total: number }) {
  return (
    <details className="mt-10 rounded-[22px] border border-line bg-surface p-5 md:p-6">
      <summary
        className="cursor-pointer text-[14.5px] font-semibold text-ink"
        data-testid="my-highlights-delete-all-open"
      >
        <Trans>Delete all highlights in this book</Trans>
      </summary>
      <p className="mt-3 text-[14.5px] text-muted" data-testid="my-highlights-delete-all-count">
        <Plural
          value={total}
          one="This deletes the highlight and their notes. It can’t be undone."
          other="This deletes all # highlights and their notes. It can’t be undone."
        />
      </p>
      <form method="post" action="/account/highlights" className="mt-4">
        <input type="hidden" name="intent" value="delete-book" />
        <input type="hidden" name="book" value={slug} />
        <Button variant="danger" data-testid="my-highlights-delete-all">
          <Trans>Delete all highlights</Trans>
        </Button>
      </form>
    </details>
  )
}

/**
 * The main page: the books that have highlights, or with a filter the matches in every book. The filters stay at one
 * place in the tree whichever list is under them, so the search box keeps its focus and text as the list changes.
 */
function MainPage({
  page,
  filter,
  notices,
}: {
  page: AllData | SearchData
  filter: HighlightFilter
  notices: ReactNode
}) {
  const { t } = useLingui()
  const hasHighlights = page.kind === 'search' || page.books.length > 0
  const offerReadwise = page.kind === 'all' && !page.readwise
  return (
    <AccountPage
      eyebrow={t`Account`}
      title={t`Highlights`}
      titleTestId="highlights-title"
      lead={t`Everything you’ve highlighted, by book. Your highlights and notes are private to your account.`}
      nav
    >
      {hasHighlights && (
        <ExportForm
          action="/account/highlights/export"
          label={t`Export all highlights`}
          data-testid="my-highlights-export-all"
        />
      )}
      {(hasHighlights || offerReadwise) && (
        <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-[14.5px]">
          {hasHighlights && (
            <Link
              to="/account/review"
              data-testid="my-highlights-daily-review"
              className="inline-flex items-center gap-1.5 font-medium text-accent underline-offset-2 hover:underline"
            >
              <Highlighter className="size-4" aria-hidden />
              <Trans>Daily review</Trans>
            </Link>
          )}
          {hasHighlights && <OrganiseLink />}
          {offerReadwise && (
            <Link
              to="/account/api-keys"
              hash="readwise"
              data-testid="my-highlights-readwise"
              className="inline-flex items-center gap-1.5 font-medium text-accent underline-offset-2 hover:underline"
            >
              <Send className="size-4" aria-hidden />
              <Trans>Send your highlights to Readwise</Trans>
            </Link>
          )}
        </div>
      )}
      {notices}
      {hasHighlights && <HighlightFilters filter={filter} tags={page.tags} />}
      {page.kind === 'search' ? (
        <SearchResults hits={page.hits} more={page.more} filter={page.filter} />
      ) : (
        <HighlightedBooks books={page.books} />
      )}
    </AccountPage>
  )
}

function HighlightedBooks({ books }: { books: AllData['books'] }) {
  const { t } = useLingui()
  return (
    <Section id="books" title={t`Your books`}>
      {books.length === 0 ? (
        <p className="text-[14.5px] text-muted" data-testid="my-highlights-empty">
          <Trans>No highlights yet. Select text while reading to highlight it.</Trans>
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
                  <Plural value={book.highlights} one="# highlight" other="# highlights" /> ·{' '}
                  <Plural value={book.notes} one="# note" other="# notes" /> ·{' '}
                  <Trans>
                    changed <DateTime iso={book.updatedAt} />
                  </Trans>
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

/**
 * The matches in every book, newest changed first. Each names its book and links to that book's list with the same
 * filter, where each highlight links to its place in the reader and can be deleted.
 */
function SearchResults({ hits, more, filter }: Pick<SearchData, 'hits' | 'more' | 'filter'>) {
  const { t } = useLingui()
  if (hits.length === 0) return <NoMatch />
  const most = MAX_SEARCH_HITS
  return (
    <Section id="matches" title={t`Matching highlights`}>
      <p
        className="mb-4 text-[14px] text-subtle"
        aria-live="polite"
        data-testid={more ? 'my-highlights-more' : 'my-highlights-count'}
      >
        {more ? (
          <Trans>Showing the {most} most recently changed matches. Add a word to narrow them.</Trans>
        ) : (
          <Plural value={hits.length} one="# highlight matches." other="# highlights match." />
        )}
      </p>
      <ul className="divide-y divide-line">
        {hits.map((hit) => (
          <li
            key={hit.id}
            className="flex gap-3 py-4 first:pt-0 last:pb-0"
            data-testid="my-highlights-hit"
            data-key={hit.id}
          >
            <span aria-hidden className={cn('w-1 shrink-0 rounded-full eink:bg-r-ink', SWATCH[hit.color])} />
            <div className="min-w-0 flex-1 text-[14.5px]">
              <HighlightBody color={hit.color} style={hit.style} text={hit.text} note={hit.note} tags={hit.tags} />
              <p className="mt-2 text-[13.5px] text-muted">
                {hit.book.removed ? (
                  <span className="font-medium text-ink">{hit.book.title}</span>
                ) : (
                  <Link
                    to="/account/highlights"
                    search={{ book: hit.book.slug, ...filter }}
                    className="font-medium text-accent underline-offset-2 hover:underline"
                    data-testid="my-highlights-hit-book"
                    data-key={hit.id}
                  >
                    {hit.book.title}
                  </Link>
                )}
                {hit.book.author && ` · ${hit.book.author}`} ·{' '}
                <Trans>
                  changed <DateTime iso={hit.updatedAt} />
                </Trans>
              </p>
              <div className="mt-2">
                <ShareImageLink id={hit.id} title={hit.book.title} />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  )
}

/** Says no highlight matches the filter, with a link that clears it on `book`'s list, or on the main page. */
function NoMatch({ book }: { book?: string }) {
  return (
    <p className="mt-8 text-[14.5px] text-muted" data-testid="my-highlights-no-match">
      <Trans>
        No highlights match.{' '}
        <Link
          to="/account/highlights"
          search={{ book }}
          className="font-medium text-accent underline-offset-2 hover:underline"
          data-testid="my-highlights-clear"
        >
          Clear filters
        </Link>
      </Trans>
    </p>
  )
}

/** A highlight's colour and style for screen readers, its passage, its note, and its tags, each a link to that tag's list. */
function HighlightBody({
  color,
  style,
  text,
  note,
  tags,
}: {
  color: HighlightColor
  style: HighlightStyle
  text: string
  note: string | null
  tags: readonly string[]
}) {
  const { t } = useLingui()
  return (
    <>
      <span className="sr-only">{t(HIGHLIGHT_OF[style][color])} </span>
      <blockquote className="font-serif leading-relaxed whitespace-pre-line text-ink [overflow-wrap:anywhere]">
        {text}
      </blockquote>
      {note && (
        <p className="mt-2 leading-relaxed whitespace-pre-line text-muted [overflow-wrap:anywhere]">
          <span className="sr-only">{t`Note:`} </span>
          {note}
        </p>
      )}
      {tags.length > 0 && (
        <ul aria-label={t`Tags`} className="mt-2 flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <li key={tag} className="min-w-0">
              <Link
                to="/account/highlights"
                search={{ tag }}
                data-testid="my-highlights-item-tag"
                data-key={tag}
                className="inline-flex min-h-6 max-w-full items-center rounded-full bg-panel px-2.5 text-[12.5px] font-medium text-muted transition [overflow-wrap:anywhere] hover:text-accent"
              >
                #{tag}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/** The filter as hidden fields, so a form posted from a filtered list comes back to the same list. */
function FilterFields({ filter }: { filter: HighlightFilter }) {
  return (
    <>
      {filter.q && <input type="hidden" name="q" value={filter.q} />}
      {filter.color && <input type="hidden" name="color" value={filter.color} />}
      {filter.noted && <input type="hidden" name="noted" value="1" />}
      {filter.tag && <input type="hidden" name="tag" value={filter.tag} />}
    </>
  )
}

/**
 * "Edit tags" under a highlight: a plain POST form, so it works without JavaScript, with the tags in one field and
 * the reader's tags in use offered from `tagList`.
 */
function TagForm({
  highlight,
  filter,
  tagList,
}: {
  highlight: HighlightView
  filter: HighlightFilter
  tagList: string
}) {
  const { t } = useLingui()
  const hint = useId()
  return (
    <details className="mt-1">
      <summary
        data-testid="my-highlights-tags-open"
        data-key={highlight.id}
        className="inline-flex min-h-9 cursor-pointer list-none items-center rounded-full px-3 text-[13px] font-medium text-accent transition hover:bg-accent/10 [&::-webkit-details-marker]:hidden"
      >
        <Trans>
          Edit tags<span className="sr-only"> of this highlight</span>
        </Trans>
      </summary>
      <form method="post" action="/account/highlights" className="mt-2 flex max-w-[520px] flex-wrap items-end gap-2">
        <input type="hidden" name="intent" value="tags" />
        <input type="hidden" name="id" value={highlight.id} />
        <FilterFields filter={filter} />
        <label className="flex min-w-[200px] flex-1 flex-col gap-1 text-[13px] font-medium text-body">
          {t`Tags`}
          <input
            type="text"
            name="tags"
            defaultValue={highlight.tags.join(' ')}
            list={tagList}
            aria-describedby={hint}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            data-testid="my-highlights-tags-input"
            data-key={highlight.id}
            className="h-11 w-full rounded-xl border border-line bg-surface px-3 text-[15px] font-normal text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15"
          />
        </label>
        <Button variant="secondary" className="h-11" data-testid="my-highlights-tags-save">
          <Trans>Save</Trans>
        </Button>
        <p id={hint} className="w-full text-[12.5px] text-subtle">
          <Trans>Single words, separated by spaces or commas. Leave it empty to remove them all.</Trans>
        </p>
      </form>
    </details>
  )
}

/**
 * "Share as image": a plain link that downloads the highlight's quote card, so it works without JavaScript. With
 * JavaScript a plain click opens the device's share sheet instead, or downloads the image where files can't be shared.
 */
function ShareImageLink({ id, title }: { id: string; title: string }) {
  const { t } = useLingui()
  const toast = useToast()
  return (
    <a
      href={highlightImageHref(id, { download: true })}
      download
      onClick={(event) => {
        /** A click with a modifier key is the browser's: a download or a new tab, as the reader asked. */
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        void shareHighlightImage({ id, title }, browserShareDeps(toast, t))
      }}
      data-testid="my-highlights-share-image"
      data-key={id}
      className="inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-accent transition hover:bg-accent/10"
    >
      <ImageDown className="size-4" aria-hidden />
      <Trans>
        Share as image<span className="sr-only"> of this highlight</span>
      </Trans>
    </a>
  )
}

function HighlightList({
  highlights,
  title,
  linked,
  filter,
  tagList,
}: {
  highlights: HighlightView[]
  /** The book's title, which a shared image is titled with. */
  title: string
  linked: boolean
  filter: HighlightFilter
  /** The id of the datalist of tags in use. */
  tagList: string
}) {
  const { i18n } = useLingui()
  return (
    <ul className="divide-y divide-line">
      {highlights.map((highlight) => (
        <li
          key={highlight.id}
          className="flex gap-3 py-4 first:pt-0 last:pb-0"
          data-testid="my-highlights-item"
          data-key={highlight.id}
        >
          <span aria-hidden className={cn('w-1 shrink-0 rounded-full eink:bg-r-ink', SWATCH[highlight.color])} />
          <div className="min-w-0 flex-1 text-[14.5px]">
            <HighlightBody
              color={highlight.color}
              style={highlight.style}
              text={highlight.text}
              note={highlight.note}
              tags={highlight.tags}
            />
            {highlight.status === 'missing' && (
              <p className="mt-2 text-[13.5px] text-muted" data-testid="my-highlights-missing" data-key={highlight.id}>
                <Trans>This passage changed or moved, so it can’t be shown on the page.</Trans>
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
                  {placeLabel(i18n, highlight.place.label)}
                </AppLink>
              )}
              <ShareImageLink id={highlight.id} title={title} />
              <form method="post" action="/account/highlights">
                <input type="hidden" name="intent" value="delete" />
                <input type="hidden" name="id" value={highlight.id} />
                <FilterFields filter={filter} />
                <button
                  type="submit"
                  data-testid="my-highlights-delete"
                  data-key={highlight.id}
                  className="inline-flex min-h-9 items-center rounded-full px-3 text-[13px] text-red-700 transition hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40"
                >
                  <Trans>
                    Delete<span className="sr-only"> this highlight</span>
                  </Trans>
                </button>
              </form>
            </div>
            <TagForm highlight={highlight} filter={filter} tagList={tagList} />
          </div>
        </li>
      ))}
    </ul>
  )
}
