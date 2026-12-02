import { Search, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { hitCountText, hitPlace } from '~/client/features/library/book-page-text'
import { HitSnippet } from '~/client/features/library/InBookSearch'
import { useInBookSearch } from '~/client/features/library/use-in-book-search'

/**
 * The search box at the top of the reader's Contents tab. From two characters its matches take the place of the
 * chapter list, `children`, which stays mounted and keeps its scroll while hidden. A match opens its page and calls
 * `onNavigate`, so the phone's drawer closes.
 */
export function ReaderSearch({
  slug,
  paged,
  onNavigate,
  children,
}: {
  slug: string
  paged: boolean
  onNavigate?: () => void
  children: ReactNode
}) {
  const [query, setQuery] = useState('')
  const trimmed = query.trim()
  const hits = useInBookSearch(slug, trimmed)
  const searching = trimmed.length >= 2

  return (
    <>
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
          placeholder="Search in book"
          aria-label="Search in book"
          className="h-11 w-full rounded-xl border border-r-line bg-r-paper pr-11 pl-9 text-[14px] text-r-ink outline-none transition placeholder:text-r-muted focus:border-r-accent focus:ring-2 focus:ring-r-accent/25 [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            data-testid="reader-search-clear"
            aria-label="Clear search"
            className="absolute top-1/2 right-0.5 grid size-10 -translate-y-1/2 place-items-center rounded-[10px] text-r-muted transition hover:bg-r-line/60 hover:text-r-ink"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
      <div hidden={searching} className="flex min-h-0 flex-1 flex-col">
        {children}
      </div>
      {searching && (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-6" aria-live="polite">
          {hits === null ? (
            <p className="px-2 py-2 text-[13px] text-r-muted">Searching…</p>
          ) : (
            <>
              <p className="eyebrow px-2 pt-1 pb-2 text-r-muted" data-testid="reader-search-count">
                {hitCountText(hits.length)}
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
                        {hitPlace(hit.chapterTitle, hit.page, paged)}
                      </span>
                      <span className="mt-1 block font-serif text-[14px] leading-[1.55] text-r-ink [overflow-wrap:anywhere]">
                        <HitSnippet snippet={hit.snippet} markClassName="rounded-sm bg-r-accent/20 px-0.5 text-r-ink" />
                      </span>
                    </AppLink>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </>
  )
}
