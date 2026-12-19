import { Trans, useLingui } from '@lingui/react/macro'
import { Search, X } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { hitCount, hitPlace } from '~/client/features/library/book-page-text'
import { HitSnippet } from '~/client/features/library/InBookSearch'
import { useInBookSearch } from '~/client/features/library/use-in-book-search'
import { searchCopy } from '~/client/features/offline/search-copy'

/**
 * Whether the reader, offline, has no copy of book `slug` it may search. The reader only opens offline from a copy,
 * so this is a guard. An empty search finds nothing, but answers null only without a copy, and reads the copy ahead
 * of the reader's first search.
 */
function useNoCopyOffline(slug: string, offline: boolean): boolean {
  const [noCopy, setNoCopy] = useState(false)
  useEffect(() => {
    if (!offline) {
      setNoCopy(false)
      return
    }
    let live = true
    searchCopy(slug, '')
      .then((found) => live && setNoCopy(found === null))
      .catch(() => live && setNoCopy(true))
    return () => {
      live = false
    }
  }, [slug, offline])
  return noCopy
}

/**
 * The search box at the top of the reader's Contents tab. From two characters its matches take the place of the
 * chapter list, `children`, which stays mounted and keeps its scroll while hidden. A match opens its page and calls
 * `onNavigate`, so the phone's drawer closes. Offline, it searches the copy on this device, and says search needs a
 * connection when there is none.
 */
export function ReaderSearch({
  slug,
  paged,
  offline = false,
  onNavigate,
  children,
}: {
  slug: string
  paged: boolean
  offline?: boolean
  onNavigate?: () => void
  children: ReactNode
}) {
  const { t } = useLingui()
  const [query, setQuery] = useState('')
  const noCopy = useNoCopyOffline(slug, offline)
  const trimmed = noCopy ? '' : query.trim()
  const hits = useInBookSearch(slug, trimmed)
  const searching = trimmed.length >= 2

  return (
    <>
      {noCopy ? (
        <p className="mx-3 mb-2 px-2 py-2 text-[13px] text-r-muted" data-testid="reader-search-offline">
          <Trans>Search needs a connection for this book.</Trans>
        </p>
      ) : (
        <div className="relative mx-3 mb-2">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-r-muted"
            aria-hidden
          />
          <input
            type="search"
            data-testid="reader-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t`Search in book`}
            aria-label={t`Search in book`}
            className="h-11 w-full rounded-xl border border-r-line bg-r-paper pr-11 pl-9 text-[14px] text-r-ink outline-none transition placeholder:text-r-muted focus:border-r-accent focus:ring-2 focus:ring-r-accent/25 [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              data-testid="reader-search-clear"
              aria-label={t`Clear search`}
              className="absolute top-1/2 right-0.5 grid size-10 -translate-y-1/2 place-items-center rounded-[10px] text-r-muted transition hover:bg-r-line/60 eink:hover:bg-transparent hover:text-r-ink"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      )}
      <div hidden={searching} className="flex min-h-0 flex-1 flex-col">
        {children}
      </div>
      {searching && <SearchResults hits={hits} paged={paged} onNavigate={onNavigate} />}
    </>
  )
}

function SearchResults({
  hits,
  paged,
  onNavigate,
}: {
  hits: ReturnType<typeof useInBookSearch>
  paged: boolean
  onNavigate?: () => void
}) {
  const { t, i18n } = useLingui()
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-6" aria-live="polite">
      {hits === null ? (
        <p className="px-2 py-2 text-[13px] text-r-muted">{t`Searching…`}</p>
      ) : (
        <>
          <p className="eyebrow px-2 pt-1 pb-2 text-r-muted" data-testid="reader-search-count">
            {i18n._(hitCount(hits.length))}
          </p>
          <ul className="space-y-2">
            {hits.map((hit) => (
              <li key={hit.href}>
                <AppLink
                  href={hit.href}
                  preload={false}
                  onClick={onNavigate}
                  data-testid="reader-search-hit"
                  data-key={hit.href}
                  className="block rounded-xl border border-r-line bg-r-paper px-3 py-2.5 transition hover:border-r-accent"
                >
                  <span className="block text-[12px] font-medium text-r-accent">
                    {i18n._(hitPlace(hit.chapterTitle, hit.page, paged))}
                  </span>
                  <span
                    dir="auto"
                    className="mt-1 block font-serif text-[14px] leading-[1.55] text-r-ink [overflow-wrap:anywhere]"
                  >
                    <HitSnippet
                      snippet={hit.snippet}
                      markClassName="rounded-sm bg-r-accent/20 px-0.5 text-r-ink eink:bg-r-ink eink:text-r-paper"
                    />
                  </span>
                </AppLink>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
