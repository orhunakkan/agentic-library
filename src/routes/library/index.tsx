import { msg, plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, Link, useNavigate, useRouter } from '@tanstack/react-router'
import { CheckCheck, Headphones, ListChecks, ListFilter, Plus, Search, X } from 'lucide-react'
import { type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { BookCard, type SelectableCard } from '~/client/components/BookCard'
import { Notice } from '~/client/features/account/ui'
import { DailyReviewCard } from '~/client/features/daily-review/DailyReviewCard'
import { primaryButton, secondaryButton } from '~/client/features/home/buttons'
import { BULK_FORM_ID, BulkBar, usePickedBooks } from '~/client/features/library/BulkBar'
import { bulkNotice } from '~/client/features/library/bulk-notice'
import { ContinueReading } from '~/client/features/library/ContinueReading'
import { emptyLibrary, libraryHeading, SIGNED_OUT_EMPTY } from '~/client/features/library/empty-state'
import {
  countBooks,
  filterByStatus,
  filterShelves,
  libraryMarks,
  resolveFilter,
} from '~/client/features/library/filter'
import {
  ANY_STATUS_LABEL,
  bulkBackField,
  type FilterChip,
  LIBRARY_STATUS_FILTERS,
  LIBRARY_STATUS_LABELS,
  type LibrarySearch,
  type LibraryStatusFilter,
  libraryChips,
  librarySearch,
  libraryStats,
  privateShelfHref,
  withoutOutcome,
} from '~/client/features/library/library-view'
import { ownShelfText } from '~/client/features/library/own-shelves'
import { QUERY_MAX, queryOf, textForQuery } from '~/client/features/library/search-text'
import { LIBRARY_SORTS, type LibrarySort, SORT_LABELS, sortShelfBooks } from '~/client/features/library/sort'
import { readRecent } from '~/client/features/reader/continue-reading'
import { LibraryStatsCard } from '~/client/features/reading-stats/LibraryStatsCard'
import { REMOVED_BOOKS_ID, RemovedBooks } from '~/client/features/removed-books/RemovedBooks'
import { describeRules } from '~/client/features/shelves/rules-text'
import { ShelfActions } from '~/client/features/shelves/ShelfActions'
import { SmartShelfDialog } from '~/client/features/shelves/SmartShelfDialog'
import type { ShelfItem } from '~/client/features/shelves/shelf-store'
import { type ShelvesApi, useShelves } from '~/client/features/shelves/use-shelves'
import { onSynced } from '~/client/features/sync/engine'
import { cn } from '~/client/lib/cn'
import { HUE_CLASSES } from '~/client/lib/hue-classes'
import { useMounted } from '~/client/lib/use-mounted'
import { getMyArticles, getMyRatings, getMyShelf, getReadingStatuses, getShelves } from '~/server/account-functions'
import { getLibrary } from '~/server/functions'
import type { Shelf, ShelfBook } from '~/shared/content/library'
import { pageI18n } from '~/shared/i18n/catalogs'
import { formatCount } from '~/shared/i18n/intl-format'
import { canonicalLinks, SITE_NAME } from '~/shared/lib/site'
import type { ReadingStatus } from '~/shared/reading-status/status'
import { isSmartShelf, type ShelfView } from '~/shared/shelves/contract'
import { shelfFilter, shelfIdOf } from '~/shared/shelves/shelves'
import { hasRule, type SmartRules } from '~/shared/shelves/smart-rules'

export const Route = createFileRoute('/library/')({
  validateSearch: librarySearch,
  loader: async ({ context }) => {
    const [library, myShelf, myArticles, shelves, statuses, ratings] = await Promise.all([
      getLibrary(),
      context.viewer ? getMyShelf() : null,
      context.viewer ? getMyArticles() : null,
      context.viewer ? getShelves() : null,
      context.viewer ? getReadingStatuses() : {},
      context.viewer ? getMyRatings() : {},
    ])
    const readerShelves: ShelfView[] = shelves?.state === 'ready' ? shelves.shelves : []
    return { ...library, myShelf, myArticles, readerShelves, statuses, ratings }
  },
  staleTime: Number.POSITIVE_INFINITY,
  head: ({ loaderData, match }) => {
    const i18n = pageI18n(match.context)
    const title = `${i18n._(msg`Library`)} | ${SITE_NAME}`
    const { description } = libraryHeading(loaderData ?? { stats: { books: 0 }, removed: [] }, i18n.locale)
    return {
      meta: [
        { title },
        { name: 'description', content: i18n._(description) },
        { property: 'og:title', content: title },
        { property: 'og:type', content: 'website' },
        { property: 'og:image', content: '/og/library.png' },
      ],
      links: canonicalLinks(match.context.appOrigin, '/library'),
    }
  },
  component: LibraryPage,
})

type LibraryData = ReturnType<typeof Route.useLoaderData>

function useLibrarySearchSync(urlQuery: string | undefined) {
  const navigate = useNavigate({ from: '/library/' })
  const router = useRouter()
  const [text, setText] = useState(urlQuery ?? '')
  const deferredQuery = useDeferredValue(text)

  const setSearch = (next: LibrarySearch) =>
    navigate({ search: (prev) => ({ ...withoutOutcome(prev), ...next }), replace: true, resetScroll: false })

  const typed = (next: string) => {
    setText(next)
    setSearch({ q: queryOf(next) })
  }

  useEffect(() => {
    const latest = librarySearch(router.latestLocation.search).q
    setText((current) => textForQuery(current, urlQuery, latest))
  }, [urlQuery, router])

  const clearFilters = () => {
    setText('')
    setSearch({ q: undefined, filter: undefined, status: undefined })
  }

  return { text, deferredQuery, setSearch, typed, clearFilters }
}

interface LibraryViewSource {
  myShelf: Shelf | null
  myArticles: Shelf | null
  shelves: readonly Shelf[]
  collections: readonly { slug: string; title: string }[]
  statuses: Readonly<Record<string, ReadingStatus>>
  ratings: Parameters<typeof libraryMarks>[1]
}

function useLibraryView(
  library: LibraryViewSource,
  readerShelves: readonly ShelfItem[],
  {
    query,
    filter,
    status,
    sort,
  }: {
    query: string
    filter: string
    status: LibraryStatusFilter | undefined
    sort: LibrarySort
  },
) {
  const statuses = useStatuses(library.statuses, status)
  const recent = useRecentReads()
  const allShelves = useMemo(
    () => [
      ...(library.myShelf ? [library.myShelf] : []),
      ...(library.myArticles ? [library.myArticles] : []),
      ...library.shelves,
    ],
    [library.myShelf, library.myArticles, library.shelves],
  )
  /** What a smart shelf's rules are matched against: each book's status and stars, and which are articles. */
  const marks = useMemo(
    () => libraryMarks(statuses, library.ratings, library.myArticles),
    [statuses, library.ratings, library.myArticles],
  )
  const shelves = useMemo(() => {
    const found = filterShelves(allShelves, query, filter, readerShelves, marks)
    return sortShelfBooks(status ? filterByStatus(found, status, statuses) : found, sort, recent)
  }, [allShelves, query, filter, readerShelves, marks, status, statuses, sort, recent])
  const covers = useMemo<ReadonlyMap<string, ShelfBook>>(
    () => new Map(allShelves.flatMap((s) => s.books.map((b) => [b.slug, b] as const))),
    [allShelves],
  )
  const collectionTitles = useMemo<ReadonlyMap<string, string>>(
    () => new Map(library.collections.map((c) => [c.slug, c.title])),
    [library.collections],
  )
  const shownSlugs = useMemo(() => new Set(shelves.flatMap((s) => s.books.map((b) => b.slug))), [shelves])
  return { allShelves, shelves, covers, collectionTitles, shownSlugs }
}

function LibraryPage() {
  const library = Route.useLoaderData()
  const signedIn = Route.useRouteContext().viewer !== null
  const urlSearch = Route.useSearch()
  const { q: urlQuery, filter: asked = 'all', sort = 'shelf', status: askedStatus } = urlSearch
  const selecting = signedIn && urlSearch.select === 1
  /** Signed out there are no statuses to filter by, so a status in the address is ignored. */
  const status = signedIn ? askedStatus : undefined
  const [makingSmart, setMakingSmart] = useState(false)
  const readerShelves = useShelves({ initial: library.readerShelves })
  const filter = resolveFilter(asked, readerShelves.shelves)
  const { text, deferredQuery, setSearch, typed, clearFilters } = useLibrarySearchSync(urlQuery)
  const { allShelves, shelves, covers, collectionTitles, shownSlugs } = useLibraryView(library, readerShelves.shelves, {
    query: deferredQuery,
    filter,
    status,
    sort,
  })
  const pressedShelf = readerShelves.shelves.find((s) => s.id === shelfIdOf(filter))
  const shown = countBooks(shelves)
  const { picked, pick, pickAll } = useBookPicker(selecting)
  /** The answer the notice no longer shows: a download leaves the page as it is, so an old refusal would stay. */
  const [pastOutcome, setPastOutcome] = useState<LibrarySearch | null>(null)

  const hasAudio = library.stats.audiobooks > 0
  const browsing = !text && filter === 'all' && !status
  const chips = libraryChips({
    collections: library.collections,
    myArticles: library.myArticles,
    audiobooks: library.stats.audiobooks,
  })
  const shelfChips = readerShelves.shelves.map((shelf) => ({
    value: shelfFilter(shelf.id),
    label: shelf.name,
    smart: isSmartShelf(shelf),
  }))

  return (
    <main id="main" className="page-wrap pt-7 md:pt-8" style={{ paddingBottom: 'var(--player-h)' }}>
      <SearchBox query={text} onChange={typed} />

      <LibraryHeader library={library} />

      {signedIn && pastOutcome !== urlSearch && (
        <BulkNoticeLine search={urlSearch} shelves={readerShelves.shelves} removedAny={library.removed.length > 0} />
      )}

      <FilterChips
        chips={chips}
        shelfChips={shelfChips}
        filter={filter}
        shown={shown}
        onSelect={(next) => setSearch({ filter: next })}
        sort={sort}
        onSort={(next) => setSearch({ sort: next === 'shelf' ? undefined : next })}
        status={signedIn ? (status ?? null) : undefined}
        onStatus={(next) => setSearch({ status: next ?? undefined })}
        onNewSmart={signedIn ? () => setMakingSmart(true) : undefined}
        selecting={signedIn && (selecting || allShelves.length > 0) ? selecting : undefined}
      />
      {makingSmart && (
        <SmartShelfDialog
          shelves={readerShelves.shelves}
          initial={status ? { statuses: [status] } : {}}
          editing={null}
          onSave={async (name, rules) => {
            const made = await readerShelves.createSmart(name ?? '', rules)
            if ('problem' in made) return made.problem
            setSearch({ filter: shelfFilter(made.id) })
            return null
          }}
          onClose={() => setMakingSmart(false)}
        />
      )}

      {browsing && (
        <div className="mt-8 flex flex-wrap gap-4 empty:hidden">
          <ContinueReading covers={covers} />
          {hasAudio && <ListenCard count={library.stats.audiobooks} />}
          {signedIn && <LibraryStatsCard />}
          {signedIn && <DailyReviewCard />}
        </div>
      )}

      <LibraryShelves
        shelves={shelves}
        pressedShelf={pressedShelf}
        readerShelves={readerShelves}
        ownShelves={library}
        collectionTitles={collectionTitles}
        browsing={browsing}
        removedAny={library.removed.length > 0}
        signedIn={signedIn}
        freeBooks={library.freeBooks}
        query={deferredQuery}
        pick={pick}
        onClear={clearFilters}
        onShelfDeleted={() => {
          setSearch({ filter: undefined })
          requestAnimationFrame(() => document.getElementById(ALL_CHIP_ID)?.focus())
        }}
      />

      {selecting && (
        <BulkBar
          shelves={readerShelves.shelves.filter((s) => !isSmartShelf(s))}
          picked={[...shownSlugs].filter((slug) => picked.has(slug)).length}
          back={bulkBackField(urlSearch)}
          onAll={() => pickAll(shownSlugs)}
          onDownload={() => setPastOutcome(urlSearch)}
        />
      )}

      {browsing && <RemovedBooks books={library.removed} />}
    </main>
  )
}

type PickBook = (slug: string) => SelectableCard

/**
 * When each book was last read, here or on a synced device. It reads browser storage, so it starts empty, as on the
 * server, and is read after mount and after each sync that brings in reading: "Recently read" applies on hydration.
 */
function useRecentReads(): ReadonlyMap<string, number> {
  const [recent, setRecent] = useState<ReadonlyMap<string, number>>(() => new Map())
  useEffect(() => {
    const read = () => setRecent(new Map(readRecent().map((entry) => [entry.bookSlug, entry.at])))
    read()
    return onSynced((kinds) => {
      if (kinds.includes('reading')) read()
    })
  }, [])
  return recent
}

/** Ticked books in select mode: the per-card checkbox bindings, the ticked set, and selecting every shown book. */
function useBookPicker(selecting: boolean) {
  const [picked, setPicked] = usePickedBooks(selecting)
  /** What a book's card needs to be ticked; a book on two shelves is ticked on both. */
  const pick: PickBook | undefined = selecting
    ? (slug) => ({
        form: BULK_FORM_ID,
        checked: picked.has(slug),
        onChange: (checked) =>
          setPicked((before) => {
            const after = new Set(before)
            if (checked) after.add(slug)
            else after.delete(slug)
            return after
          }),
      })
    : undefined
  const pickAll = (slugs: ReadonlySet<string>) => setPicked((before) => new Set([...before, ...slugs]))
  return { picked, pick, pickAll }
}

function LibraryHeader({ library }: { library: Pick<LibraryData, 'stats' | 'removed'> }) {
  const { t, i18n } = useLingui()
  const stats = libraryStats(library.stats)
  return (
    <>
      <div className="mt-9 flex flex-wrap items-end gap-x-6 gap-y-4">
        <h1
          data-testid="library-title"
          className="font-display text-[clamp(44px,5vw,60px)] leading-none font-bold tracking-[-0.03em] text-ink"
        >
          <Trans>Library</Trans>
        </h1>
        {libraryHeading(library, i18n.locale).showsStats && (
          <aside aria-label={t`Library stats`}>
            <dl className="flex flex-wrap gap-2">
              {stats.map(({ key, label, value }) => (
                <div
                  key={key}
                  data-testid="library-stat"
                  data-key={key}
                  className="flex items-baseline gap-2 rounded-full border border-line bg-surface px-3.5 py-1.5"
                >
                  <dt className="text-[13px] text-subtle">{t(label)}</dt>
                  <dd className="text-[15px] font-semibold text-ink tabular">{formatCount(i18n.locale, value)}</dd>
                </div>
              ))}
            </dl>
          </aside>
        )}
      </div>
      <p className="mt-3 max-w-[56ch] text-[17px] leading-relaxed text-body">
        <Trans>Books to read and listen to, free and in your browser. Search the shelves, or add your own.</Trans>
      </p>
    </>
  )
}

function LibraryShelves({
  shelves,
  pressedShelf,
  readerShelves,
  ownShelves,
  collectionTitles,
  browsing,
  removedAny,
  signedIn,
  freeBooks,
  query,
  pick,
  onClear,
  onShelfDeleted,
}: {
  shelves: readonly Shelf[]
  pressedShelf: ShelfItem | undefined
  readerShelves: ShelvesApi
  ownShelves: Pick<LibraryData, 'myShelf' | 'myArticles'>
  collectionTitles: ReadonlyMap<string, string>
  browsing: boolean
  removedAny: boolean
  signedIn: boolean
  freeBooks: boolean
  query: string
  pick: PickBook | undefined
  onClear: () => void
  onShelfDeleted: () => void
}) {
  const { t } = useLingui()
  if (shelves.length === 0) {
    return (
      <NoRows
        browsing={browsing}
        removedAny={removedAny}
        signedIn={signedIn}
        freeBooks={freeBooks}
        query={query}
        onClear={onClear}
      />
    )
  }
  return shelves.map((shelf) => {
    if (pressedShelf && shelf.slug === shelfFilter(pressedShelf.id)) {
      return (
        <ReaderShelfRow
          key={shelf.slug}
          shelf={shelf}
          readerShelf={pressedShelf}
          api={readerShelves}
          searching={query.trim() !== ''}
          pick={pick}
          onDeleted={onShelfDeleted}
        />
      )
    }
    const privateHref = privateShelfHref(shelf.slug, ownShelves)
    return (
      <ShelfRow
        key={shelf.slug}
        shelf={shelf}
        collection={privateHref ? t`Private` : collectionTitles.get(shelf.collectionSlug)}
        href={privateHref}
        pick={pick}
      />
    )
  })
}

/** What the last bulk action came to, with a link to Removed books once it has put a catalogue book there. */
function BulkNoticeLine({
  search,
  shelves,
  removedAny,
}: {
  search: LibrarySearch
  shelves: readonly { id: string; name: string }[]
  removedAny: boolean
}) {
  const { i18n } = useLingui()
  const mounted = useMounted()
  /** The server doesn't know the reader's zone, so it writes a time in UTC until the browser writes its own. */
  const notice = bulkNotice(search, { shelves, i18n, timeZone: mounted ? undefined : 'UTC' })
  if (!notice) return null
  return (
    <Notice kind={notice.kind} data-testid="library-bulk-notice">
      {notice.text}
      {notice.seeRemoved && removedAny && (
        <>
          {' '}
          <AppLink
            href={`/library#${REMOVED_BOOKS_ID}`}
            data-testid="library-see-removed"
            className="font-semibold underline"
          >
            <Trans>See removed books</Trans>
          </AppLink>
        </>
      )}
    </Notice>
  )
}

/** Turns select mode on and off, at the same search: one link, so it keeps the focus when it changes. */
function SelectLink({ selecting }: { selecting: boolean }) {
  return (
    <Link
      from="/library/"
      to="/library"
      search={(prev) => ({ ...withoutOutcome(prev), select: selecting ? undefined : 1 })}
      resetScroll={false}
      activeOptions={{ exact: true, includeSearch: true }}
      data-testid={selecting ? 'library-select-done' : 'library-select'}
      className={cn(MENU_CLASS, 'inline-flex items-center gap-1.5')}
    >
      {selecting ? <CheckCheck className="size-4" aria-hidden /> : <ListChecks className="size-4" aria-hidden />}
      {selecting ? <Trans>Done</Trans> : <Trans>Select</Trans>}
    </Link>
  )
}

function NoRows({
  browsing,
  removedAny,
  signedIn,
  freeBooks,
  query,
  onClear,
}: {
  browsing: boolean
  removedAny: boolean
  signedIn: boolean
  /** Whether the books page searches Project Gutenberg's free books, which an empty library points to. */
  freeBooks: boolean
  query: string
  onClear: () => void
}) {
  switch (emptyLibrary({ browsing, removedAny, signedIn })) {
    case 'no-results':
      return <NoResults query={query} onClear={onClear} />
    case 'removed':
      return <EverythingRemoved />
    case 'empty':
      return <EmptyLibrary freeBooks={freeBooks} />
    case 'signed-out':
      return <SignedOutEmpty />
  }
}

function EmptyCard({ testId, title, children }: { testId: string; title: ReactNode; children: ReactNode }) {
  return (
    <div className="mt-10 rounded-[22px] bg-surface p-10 text-center">
      <p className="font-display text-[22px] font-bold text-ink" data-testid={testId}>
        {title}
      </p>
      {children}
    </div>
  )
}

function SignedOutEmpty() {
  const { t } = useLingui()
  const { title, body, createAccount, signIn } = SIGNED_OUT_EMPTY
  return (
    <EmptyCard testId="library-signed-out-empty" title={t(title)}>
      <p className="mx-auto mt-2 max-w-[48ch] text-[15px] text-muted">{t(body)}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Link to={createAccount.href} className={primaryButton()} data-testid="library-create-account">
          {t(createAccount.label)}
        </Link>
        <Link
          to={signIn.href}
          search={{ next: signIn.next }}
          className={secondaryButton()}
          data-testid="library-sign-in"
        >
          {t(signIn.label)}
        </Link>
      </div>
    </EmptyCard>
  )
}

function EverythingRemoved() {
  const { t } = useLingui()
  return (
    <EmptyCard testId="library-everything-removed" title={t`You removed every book from your library.`}>
      <p className="mt-2 text-[15px] text-muted">
        <Trans>Restore one below to put it back.</Trans>
      </p>
    </EmptyCard>
  )
}

const EMPTY_LINK =
  'font-semibold text-ink underline decoration-line underline-offset-4 transition hover:decoration-accent'

function EmptyLibrary({ freeBooks }: { freeBooks: boolean }) {
  const { t } = useLingui()
  return (
    <EmptyCard testId="library-empty" title={t`Your library is empty.`}>
      <p className="mt-2 text-[15px] text-muted">
        {freeBooks ? (
          <Trans>
            <AppLink href="/account/books" data-testid="library-import-book" className={EMPTY_LINK}>
              Import a book
            </AppLink>
            , or{' '}
            <AppLink href="/account/books#free-books" data-testid="library-free-books" className={EMPTY_LINK}>
              find a free public-domain book
            </AppLink>
            , to start reading.
          </Trans>
        ) : (
          <Trans>
            <AppLink href="/account/books" data-testid="library-import-book" className={EMPTY_LINK}>
              Import a book
            </AppLink>{' '}
            to start reading.
          </Trans>
        )}
      </p>
    </EmptyCard>
  )
}

function SearchBox({ query, onChange }: { query: string; onChange: (query: string) => void }) {
  const { t } = useLingui()
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <div className="relative max-w-[640px]">
      <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-subtle" aria-hidden />
      <input
        ref={inputRef}
        type="search"
        data-testid="library-search"
        value={query}
        maxLength={QUERY_MAX}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t`Title, author or series`}
        aria-label={t`Search books`}
        className="h-12 w-full rounded-[14px] border border-line bg-surface pr-24 pl-[46px] text-[15px] text-ink outline-none transition placeholder:text-subtle focus:border-accent focus:ring-4 focus:ring-accent/15 [&::-webkit-search-cancel-button]:hidden"
      />
      {query && (
        <button
          type="button"
          data-testid="library-search-clear"
          onClick={() => {
            onChange('')
            inputRef.current?.focus()
          }}
          className="absolute top-1/2 right-1.5 flex h-9 -translate-y-1/2 items-center gap-1 rounded-[10px] px-3 text-[13px] font-medium text-subtle transition hover:bg-panel hover:text-ink"
        >
          <X className="size-3.5" aria-hidden />
          <Trans>Clear</Trans>
        </button>
      )}
    </div>
  )
}

const ALL_CHIP_ID = 'library-filter-all'

const MENU_CLASS =
  'h-11 rounded-full border border-line bg-surface px-4 text-[14px] font-semibold text-body outline-none transition hover:border-accent-line hover:text-ink focus-visible:border-accent focus-visible:ring-4 focus-visible:ring-accent/15'

/**
 * The reader's statuses by book slug. The loader's are kept as long as the page is, so each time a status is picked
 * they are read again: a book opened or finished since then is filtered by where the reader is now.
 */
function useStatuses(
  loaded: Readonly<Record<string, ReadingStatus>>,
  status: LibraryStatusFilter | undefined,
): Readonly<Record<string, ReadingStatus>> {
  const [fresh, setFresh] = useState<{ from: typeof loaded; statuses: typeof loaded } | null>(null)
  useEffect(() => {
    if (!status) return
    let live = true
    getReadingStatuses()
      .then((statuses) => {
        if (live) setFresh({ from: loaded, statuses })
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [status, loaded])
  return fresh && fresh.from === loaded ? fresh.statuses : loaded
}

function FilterChipButton({
  chip,
  active,
  onSelect,
}: {
  chip: FilterChip
  active: boolean
  onSelect: (filter: string | undefined) => void
}) {
  const { t } = useLingui()
  return (
    <button
      id={chip.value === 'all' ? ALL_CHIP_ID : undefined}
      data-testid="library-filter"
      data-key={chip.value}
      data-smart={chip.smart || undefined}
      type="button"
      aria-pressed={active}
      onClick={() => onSelect(chip.value === 'all' ? undefined : chip.value)}
      className={cn(
        'inline-flex h-11 max-w-full items-center gap-1.5 rounded-full border px-4 text-[14px] font-semibold transition',
        active
          ? 'border-accent-fill bg-accent-fill text-on-accent'
          : 'border-line bg-surface text-body hover:border-accent-line hover:text-ink',
      )}
    >
      {chip.value === 'audio' && <Headphones className="size-3.5" aria-hidden />}
      {chip.smart && <ListFilter className="size-3.5" aria-hidden />}
      <span className="truncate">{typeof chip.label === 'string' ? chip.label : t(chip.label)}</span>
    </button>
  )
}

function LibraryControls({
  shown,
  sort,
  onSort,
  status,
  onStatus,
  selecting,
}: {
  shown: number
  sort: LibrarySort
  onSort: (sort: LibrarySort) => void
  status: LibraryStatusFilter | null | undefined
  onStatus: (status: LibraryStatusFilter | null) => void
  selecting: boolean | undefined
}) {
  const { t, i18n } = useLingui()
  const shownCount = formatCount(i18n.locale, shown)
  return (
    <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 pt-1 sm:ml-auto sm:w-auto sm:pt-0">
      <p className="text-[14px] text-subtle" aria-live="polite" data-testid="library-count">
        {t`${plural(shown, { one: `Showing ${shownCount} book`, other: `Showing ${shownCount} books` })}`}
      </p>
      <label className="flex items-center gap-2 text-[14px] text-subtle">
        <Trans>Sort</Trans>
        <select
          data-testid="library-sort"
          value={sort}
          onChange={(e) => {
            const next = LIBRARY_SORTS.find((s) => s === e.target.value)
            if (next) onSort(next)
          }}
          className={MENU_CLASS}
        >
          {LIBRARY_SORTS.map((option) => (
            <option key={option} value={option}>
              {t(SORT_LABELS[option])}
            </option>
          ))}
        </select>
      </label>
      {status !== undefined && (
        <label className="flex items-center gap-2 text-[14px] text-subtle">
          <Trans>Status</Trans>
          <select
            data-testid="library-status"
            value={status ?? ''}
            onChange={(e) => onStatus(LIBRARY_STATUS_FILTERS.find((s) => s === e.target.value) ?? null)}
            className={MENU_CLASS}
          >
            <option value="">{t(ANY_STATUS_LABEL)}</option>
            {LIBRARY_STATUS_FILTERS.map((option) => (
              <option key={option} value={option}>
                {t(LIBRARY_STATUS_LABELS[option])}
              </option>
            ))}
          </select>
        </label>
      )}
      {selecting !== undefined && <SelectLink selecting={selecting} />}
    </div>
  )
}

function FilterChips({
  chips,
  shelfChips,
  filter,
  shown,
  onSelect,
  sort,
  onSort,
  status,
  onStatus,
  onNewSmart,
  selecting,
}: {
  chips: FilterChip[]
  shelfChips: FilterChip[]
  filter: string
  shown: number
  onSelect: (filter: string | undefined) => void
  sort: LibrarySort
  onSort: (sort: LibrarySort) => void
  /** The status picked, null for any; undefined leaves the menu out, as for a visitor who is signed out. */
  status: LibraryStatusFilter | null | undefined
  onStatus: (status: LibraryStatusFilter | null) => void
  /** Opens the new smart shelf dialog; undefined leaves the button out, as for a visitor who is signed out. */
  onNewSmart: (() => void) | undefined
  /** Whether books are being ticked; undefined leaves the link out, as signed out or with no books. */
  selecting: boolean | undefined
}) {
  const { t } = useLingui()
  return (
    <fieldset aria-label={t`Filter books`} className="mt-5 flex min-w-0 flex-wrap items-center gap-2">
      {chips.map((chip) => (
        <FilterChipButton key={chip.value} chip={chip} active={filter === chip.value} onSelect={onSelect} />
      ))}
      <LibraryControls
        shown={shown}
        sort={sort}
        onSort={onSort}
        status={status}
        onStatus={onStatus}
        selecting={selecting}
      />
      {(shelfChips.length > 0 || onNewSmart) && (
        <>
          <span aria-hidden className="basis-full" />
          <span className="mr-1 text-[14px] text-subtle">
            <Trans>Your shelves</Trans>
          </span>
          {shelfChips.map((chip) => (
            <FilterChipButton key={chip.value} chip={chip} active={filter === chip.value} onSelect={onSelect} />
          ))}
          {onNewSmart && (
            <button
              type="button"
              data-testid="library-new-smart-shelf"
              onClick={onNewSmart}
              className="inline-flex h-11 items-center gap-1.5 rounded-full border border-dashed border-line px-4 text-[14px] font-semibold text-subtle transition hover:border-accent-line hover:text-ink"
            >
              <Plus className="size-3.5" aria-hidden />
              <Trans>New smart shelf</Trans>
            </button>
          )}
        </>
      )}
    </fieldset>
  )
}

function NoResults({ query, onClear }: { query: string; onClear: () => void }) {
  const { t } = useLingui()
  const searched = query.trim()
  return (
    <EmptyCard
      testId="library-no-results"
      title={searched ? t`No results for “${searched}”. Try another word.` : t`No books match these filters.`}
    >
      <button
        type="button"
        onClick={onClear}
        data-testid="library-clear-filters"
        className="mt-5 inline-flex h-11 items-center rounded-xl bg-accent-fill px-5 text-[15px] font-semibold text-on-accent transition hover:brightness-105"
      >
        <Trans>Clear filters</Trans>
      </button>
    </EmptyCard>
  )
}

function ListenCard({ count }: { count: number }) {
  const { t, i18n } = useLingui()
  const audiobooks = formatCount(i18n.locale, count)
  return (
    <section
      aria-labelledby="listen-card-title"
      className="flex min-w-0 flex-[1_1_280px] flex-col justify-between gap-4 rounded-[22px] border border-line bg-surface p-6"
    >
      <div>
        <h2 id="listen-card-title" className="eyebrow text-hue-cyan-ink">
          <Trans>Listen</Trans>
        </h2>
        <p
          className="mt-2 font-display text-[22px] font-bold tracking-[-0.02em] text-ink"
          data-testid="library-audiobook-count"
        >
          {t`${plural(count, { one: `${audiobooks} audiobook`, other: `${audiobooks} audiobooks` })}`}
        </p>
      </div>
      <AppLink
        href="/library?filter=audio"
        data-testid="library-browse-audiobooks"
        className="inline-flex h-11 w-fit items-center gap-2 rounded-xl bg-hue-cyan px-5 text-[15px] font-semibold text-on-hue transition hover:-translate-y-0.5"
      >
        <Headphones className="size-4" aria-hidden />
        <Trans>Browse audiobooks</Trans>
      </AppLink>
    </section>
  )
}

function ReaderShelfRow({
  shelf,
  readerShelf,
  api,
  searching,
  pick,
  onDeleted,
}: {
  shelf: Shelf
  readerShelf: ShelfItem
  api: ShelvesApi
  searching: boolean
  pick: PickBook | undefined
  onDeleted: () => void
}) {
  const { t, i18n } = useLingui()
  const count = shelf.books.length
  const books = formatCount(i18n.locale, count)
  const shelfName = readerShelf.name
  return (
    <ShelfActions shelf={readerShelf} titleId={`${shelf.slug}-title`} api={api} onDeleted={onDeleted}>
      {({ heading, actions, notice }) => (
        <ShelfRow
          shelf={shelf}
          pick={pick}
          collection={isSmartShelf(readerShelf) ? t`Smart shelf` : t`Your shelf`}
          heading={heading}
          actions={actions}
          count={t`${plural(count, { one: `${books} book`, other: `${books} books` })}`}
        >
          {notice}
          {isSmartShelf(readerShelf) ? (
            <SmartShelfLines rules={readerShelf.rules} empty={shelf.books.length === 0 && !searching} />
          ) : (
            readerShelf.books.length === 0 &&
            !searching && (
              <p className="mt-3 text-[15px] text-muted" data-testid="shelf-empty">
                <Trans>No books on “{shelfName}” yet. Open a book and choose Add to shelf.</Trans>
              </p>
            )
          )}
        </ShelfRow>
      )}
    </ShelfActions>
  )
}

/** Under a smart shelf's name: its rules, and what to do when nothing meets them or they can't be read. */
function SmartShelfLines({ rules, empty }: { rules: SmartRules; empty: boolean }) {
  const { i18n } = useLingui()
  if (!hasRule(rules))
    return (
      <p className="mt-3 text-[15px] text-muted" data-testid="smart-shelf-empty">
        <Trans>These rules can’t be read any more. Edit them to use this shelf.</Trans>
      </p>
    )
  return (
    <>
      <p className="mt-2 max-w-[72ch] text-[14.5px] leading-relaxed text-muted" data-testid="smart-shelf-rules">
        {describeRules(rules, i18n)}
      </p>
      {empty && (
        <p className="mt-3 text-[15px] text-muted" data-testid="smart-shelf-empty">
          <Trans>No books match these rules yet.</Trans>
        </p>
      )}
    </>
  )
}

function ShelfRow({
  shelf,
  collection,
  href,
  heading,
  actions,
  count,
  pick,
  children,
}: {
  shelf: Shelf
  collection?: string
  href?: string
  heading?: ReactNode
  actions?: ReactNode
  count?: string
  /** In select mode, what each book's card needs to be ticked instead of opened. */
  pick: PickBook | undefined
  children?: ReactNode
}) {
  const { t } = useLingui()
  const own = ownShelfText(shelf.slug)
  const volumes = shelf.books.length
  return (
    <section
      id={shelf.slug}
      data-testid="library-shelf"
      data-key={shelf.slug}
      aria-labelledby={`${shelf.slug}-title`}
      className="mt-11 scroll-mt-[calc(var(--site-nav-h)+24px)]"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span aria-hidden className={cn('size-3 shrink-0 rounded-full', HUE_CLASSES[shelf.hue].dot)} />
        {heading ?? (
          <h2
            id={`${shelf.slug}-title`}
            className="font-display text-[26px] leading-tight font-bold tracking-[-0.02em] text-ink"
          >
            <AppLink
              href={href ?? `/library/${shelf.slug}`}
              data-testid="library-shelf-link"
              data-key={shelf.slug}
              className="transition hover:text-accent"
            >
              {own ? t(own.title) : shelf.title}
            </AppLink>
          </h2>
        )}
        {collection && <span className="text-[14px] text-subtle">{collection}</span>}
        <span
          data-testid="library-shelf-count"
          data-key={shelf.slug}
          className="rounded-full bg-panel px-2.5 py-1 text-[12px] font-semibold text-body"
        >
          {count ?? t`${volumes} vol.`}
        </span>
        {shelf.hasAudio && (
          <span className="rounded-full bg-hue-cyan px-2.5 py-1 text-[12px] font-semibold text-on-hue">
            <Trans>Audio</Trans>
          </span>
        )}
        {actions}
      </div>
      {children}
      {shelf.description && (
        <p className="mt-2 line-clamp-2 max-w-[72ch] text-[14.5px] leading-relaxed text-muted">
          {own ? t(own.description) : shelf.description}
        </p>
      )}
      <ul className="mt-4 grid grid-cols-2 gap-x-5 gap-y-6 sm:grid-cols-[repeat(auto-fill,minmax(150px,1fr))]">
        {shelf.books.map((book) => (
          <li key={book.slug}>
            <BookCard book={book} selectable={pick?.(book.slug)} />
          </li>
        ))}
      </ul>
    </section>
  )
}
