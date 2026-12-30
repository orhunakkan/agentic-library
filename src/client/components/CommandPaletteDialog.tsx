import { Dialog } from '@base-ui/react/dialog'
import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useRouteContext, useRouter } from '@tanstack/react-router'
import { BookOpen, CornerDownLeft, Layers, Newspaper, Search, TextQuote } from 'lucide-react'
import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { HIT_MARK_CLASS, HitSnippet } from '~/client/features/library/InBookSearch'
import { searchesText, useLibrarySearch } from '~/client/features/library/use-library-search'
import { cn } from '~/client/lib/cn'
import { getMySearchIndex } from '~/server/account-functions'
import { getSearchIndex } from '~/server/functions'
import type { SearchEntry } from '~/shared/content/search-index'
import { matchesQuery } from '~/shared/lib/search'
import type { LibraryHit } from '~/shared/library-search/query'
import { getSearchIndexVersion } from './CommandPalette'

type Entry = SearchEntry

const KIND_ORDER: Record<Entry['kind'], number> = { book: 0, series: 1, chapter: 2 }
const KIND_ICON = { book: BookOpen, series: Layers, chapter: TextQuote }
/** A series' line under its title: its number of books. */
const seriesBooks = (bookCount: number) => msg`${plural(bookCount, { one: '# book', other: '# books' })}`

const HIT_ICON = { book: BookOpen, article: Newspaper }
/** Where a text hit is: its chapter and page. */
const hitPlace = (hit: LibraryHit) => msg`${hit.chapterTitle} · p. ${hit.page}`

/** What the status line tells a screen reader once the text search has answered. */
const textFound = (count: number) =>
  count === 0
    ? msg`Nothing found in the text of your books`
    : msg`${plural(count, { one: '# page found in the text of your books', other: '# pages found in the text of your books' })}`

const KIND_LABEL: Record<Entry['kind'], MessageDescriptor> = {
  book: msg`Book`,
  series: msg`Series`,
  chapter: msg`Chapter`,
}

/** What the palette says it searches: the reader's own books too when signed in, the library's alone when not. */
const wording = (signedIn: boolean) =>
  signedIn
    ? { title: msg`Search your books, series and chapters`, label: msg`Search your books, series and chapters` }
    : { title: msg`Search the library`, label: msg`Search books, series and chapters` }

let cachedVersion = -1
let indexPromise: Promise<Entry[]> | undefined

function useSearchEntries(signedIn: boolean) {
  const [catalogue, setCatalogue] = useState<Entry[] | null>(null)
  /** The reader's own books and chapters, asked for each time the palette opens; none signed out or when that fails. */
  const [own, setOwn] = useState<Entry[] | null>(signedIn ? null : [])

  useEffect(() => {
    const version = getSearchIndexVersion()
    if (cachedVersion !== version || !indexPromise) {
      cachedVersion = version
      indexPromise = getSearchIndex()
    }
    let live = true
    indexPromise.then((list) => live && setCatalogue(list)).catch(() => (indexPromise = undefined))
    if (signedIn) {
      getMySearchIndex()
        .then((list) => live && setOwn(list))
        .catch(() => live && setOwn([]))
    }
    return () => {
      live = false
    }
  }, [signedIn])

  return useMemo(() => (catalogue && own ? [...own, ...catalogue] : null), [catalogue, own])
}

function PaletteOptionRow({
  index,
  active,
  icon: Icon,
  testId,
  dataKey,
  align,
  onHover,
  onSelect,
  children,
}: {
  index: number
  active: boolean
  icon: typeof BookOpen
  testId: string
  dataKey?: string
  align: 'center' | 'start'
  onHover: () => void
  onSelect: () => void
  children: ReactNode
}) {
  return (
    <div
      id={`palette-${index}`}
      data-index={index}
      role="option"
      tabIndex={-1}
      aria-selected={active}
      onMouseMove={onHover}
      onClick={onSelect}
      onKeyDown={() => {}}
      data-testid={testId}
      data-key={dataKey}
      className={cn(
        'flex cursor-pointer gap-3 rounded-xl px-3 py-2.5',
        align === 'center' ? 'items-center' : 'items-start',
        active ? 'bg-panel' : 'hover:bg-panel/60',
      )}
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-panel text-accent">
        <Icon className="size-[18px]" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">{children}</span>
      {active && (
        <CornerDownLeft
          className={align === 'center' ? 'size-4 text-subtle' : 'mt-2.5 size-4 shrink-0 text-subtle'}
          aria-hidden
        />
      )}
    </div>
  )
}

function filterSearchEntries(entries: Entry[] | null, shownQuery: string): Entry[] {
  if (!entries) return []
  const pool = shownQuery
    ? entries.filter((entry) => matchesQuery(shownQuery, [entry.title, entry.context]))
    : entries.filter((entry) => entry.kind !== 'chapter')
  return [...pool].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]).slice(0, 40)
}

function PaletteTextHits({
  hits,
  offset,
  active,
  onHover,
  onSelect,
}: {
  hits: LibraryHit[]
  offset: number
  active: number
  onHover: (index: number) => void
  onSelect: (href: string) => void
}) {
  const { t } = useLingui()
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of options in a listbox, which a fieldset of form controls is not.
    <div role="group" aria-labelledby="palette-text-hits" data-testid="search-text-hits" className="mt-1">
      <div id="palette-text-hits" className="px-3 pt-3 pb-1.5 font-medium text-[12px] text-subtle">
        {t`In the text of your books`}
      </div>
      {hits.map((hit, hitIndex) => {
        const index = offset + hitIndex
        return (
          <PaletteOptionRow
            key={hit.href}
            index={index}
            active={index === active}
            icon={HIT_ICON[hit.kind]}
            testId="search-text-hit"
            align="start"
            onHover={() => onHover(index)}
            onSelect={() => onSelect(hit.href)}
          >
            <span className="block truncate font-medium text-ink">{hit.bookTitle}</span>
            <span className="block truncate text-[13px] text-subtle">{t(hitPlace(hit))}</span>
            <span className="mt-0.5 line-clamp-2 text-[13px] text-muted">
              <HitSnippet snippet={hit.snippet} markClassName={HIT_MARK_CLASS} />
            </span>
          </PaletteOptionRow>
        )
      })}
    </div>
  )
}

function usePaletteNavigation({
  optionHrefs,
  query,
  entries,
  onClose,
}: {
  optionHrefs: readonly string[]
  query: string
  entries: Entry[] | null
  onClose: () => void
}) {
  const router = useRouter()
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  /** The list the highlight is in changes under it when the query changes or the titles arrive after the text hits. */
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset the highlight whenever the query or the titles change.
  useEffect(() => setActive(0), [query, entries])
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const navigateTo = (href: string | undefined) => {
    if (href === undefined) return
    onClose()
    void router.navigate({ href })
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((i) => Math.min(optionHrefs.length - 1, i + 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((i) => Math.max(0, i - 1))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      navigateTo(optionHrefs[active])
    }
  }

  return { active, setActive, listRef, navigateTo, handleKeyDown }
}

function PaletteCatalogueResults({
  results,
  active,
  onHover,
  onSelect,
}: {
  results: readonly Entry[]
  active: number
  onHover: (index: number) => void
  onSelect: (href: string) => void
}) {
  const { t } = useLingui()
  return (
    <>
      {results.map((entry, i) => (
        <PaletteOptionRow
          key={`${entry.kind}:${entry.href}`}
          index={i}
          active={i === active}
          icon={KIND_ICON[entry.kind]}
          testId="search-result"
          dataKey={`${entry.kind}:${entry.href}`}
          align="center"
          onHover={() => onHover(i)}
          onSelect={() => onSelect(entry.href)}
        >
          <span className="block truncate font-medium text-ink">{entry.title}</span>
          <span className="block truncate text-[13px] text-subtle">
            {t(KIND_LABEL[entry.kind])} ·{' '}
            {entry.bookCount === undefined ? entry.context : t(seriesBooks(entry.bookCount))}
          </span>
        </PaletteOptionRow>
      ))}
    </>
  )
}

function PaletteBody({ signedIn, label, onClose }: { signedIn: boolean; label: string; onClose: () => void }) {
  const entries = useSearchEntries(signedIn)
  const [query, setQuery] = useState('')
  const { t } = useLingui()
  const shownQuery = query.trim()

  const results = useMemo(() => filterSearchEntries(entries, shownQuery), [entries, shownQuery])

  /** Pages of the reader's own books whose text matched; null signed out, under two characters, or while searching. */
  const textHits = useLibrarySearch(shownQuery, signedIn)
  const searchingText = searchesText(shownQuery, signedIn) && textHits === null
  const optionHrefs = useMemo(
    () => [...results.map((entry) => entry.href), ...(textHits ?? []).map((hit) => hit.href)],
    [results, textHits],
  )
  const { active, setActive, listRef, navigateTo, handleKeyDown } = usePaletteNavigation({
    optionHrefs,
    query,
    entries,
    onClose,
  })

  return (
    <div>
      <div className="flex items-center gap-3 border-b border-line px-4">
        <Search className="size-5 shrink-0 text-subtle" aria-hidden />
        <input
          // biome-ignore lint/a11y/noAutofocus: the palette exists to be typed into.
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={label}
          aria-label={label}
          role="combobox"
          data-testid="search-input"
          aria-expanded="true"
          aria-controls="palette-results"
          aria-activedescendant={optionHrefs[active] !== undefined ? `palette-${active}` : undefined}
          className="h-14 flex-1 bg-transparent text-[16px] text-ink outline-none placeholder:text-subtle"
        />
        <kbd className="rounded-md border border-line px-1.5 py-0.5 text-[11px] text-subtle">{t`Esc`}</kbd>
      </div>
      <div
        ref={listRef}
        id="palette-results"
        role="listbox"
        aria-label={t`Results`}
        data-testid="search-results"
        className="max-h-[52vh] overflow-y-auto p-2"
      >
        {!entries && (
          <p className="px-3 py-6 text-center text-sm text-subtle" data-testid="search-loading">
            {t`Loading the catalogue…`}
          </p>
        )}
        {entries && optionHrefs.length === 0 && !searchingText && (
          <p className="px-3 py-6 text-center text-sm text-subtle" data-testid="search-empty">
            <Trans>No results for “{shownQuery}”. Try another word.</Trans>
          </p>
        )}
        <PaletteCatalogueResults results={results} active={active} onHover={setActive} onSelect={navigateTo} />
        {textHits && textHits.length > 0 && (
          <PaletteTextHits
            hits={textHits}
            offset={results.length}
            active={active}
            onHover={setActive}
            onSelect={navigateTo}
          />
        )}
      </div>
      {signedIn && (
        <div role="status" className="empty:hidden">
          {searchingText && entries && (
            <p className="border-t border-line px-4 py-2.5 text-[13px] text-subtle" data-testid="search-text-loading">
              {t`Searching the text of your books…`}
            </p>
          )}
          {textHits && <span className="sr-only">{t(textFound(textHits.length))}</span>}
        </div>
      )}
    </div>
  )
}

export default function CommandPaletteDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const signedIn = useRouteContext({ from: '__root__' }).viewer != null
  const words = wording(signedIn)
  const { t } = useLingui()
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[90] bg-black/55 backdrop-blur-[3px] transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Dialog.Popup className="fixed top-[12vh] left-1/2 z-[91] w-[min(640px,calc(100vw-24px))] -translate-x-1/2 overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_30px_60px_-30px_rgb(0_0_0/0.6)] transition duration-200 data-ending-style:scale-[.98] data-ending-style:opacity-0 data-starting-style:scale-[.98] data-starting-style:opacity-0">
          <Dialog.Title className="sr-only">{t(words.title)}</Dialog.Title>
          {open && <PaletteBody signedIn={signedIn} label={t(words.label)} onClose={() => onOpenChange(false)} />}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
