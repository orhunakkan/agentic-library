import { useLingui } from '@lingui/react/macro'
import { Search, X } from 'lucide-react'
import { AppLink } from '~/client/components/AppLink'
import { hitCount, hitPlace } from '~/client/features/library/book-page-text'
import type { BookSearchHit } from '~/shared/content/book-search'

/** The book page's "Search in book" box, with a button that clears it once it has text. */
export function InBookSearchBox({ query, onQuery }: { query: string; onQuery: (query: string) => void }) {
  const { t } = useLingui()
  return (
    <div className="relative w-full sm:w-72">
      <Search
        className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-subtle"
        aria-hidden
      />
      <input
        type="search"
        data-testid="book-search"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        placeholder={t`Search in book`}
        aria-label={t`Search in book`}
        className="h-12 w-full rounded-[14px] border border-line bg-surface pr-11 pl-10 text-[15px] text-ink outline-none transition placeholder:text-subtle focus:border-accent focus:ring-4 focus:ring-accent/15 [&::-webkit-search-cancel-button]:hidden"
      />
      {query && (
        <button
          type="button"
          onClick={() => onQuery('')}
          data-testid="book-search-clear"
          aria-label={t`Clear`}
          className="absolute top-1/2 right-1 grid size-10 -translate-y-1/2 place-items-center rounded-[10px] text-subtle hover:bg-panel hover:text-ink"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  )
}

/** How the book page's text matches mark the words that matched; the ⌘K palette's text hits mark them the same way. */
export const HIT_MARK_CLASS = 'rounded-sm bg-hue-amber/30 px-0.5 text-ink'

/** A match's snippet, with the words that matched marked. `markClassName` colours the marks for where it's shown. */
export function HitSnippet({ snippet, markClassName }: { snippet: BookSearchHit['snippet']; markClassName: string }) {
  return snippet.map((part, i) =>
    part.hit ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: snippet parts are static per result.
      <mark key={i} className={markClassName}>
        {part.text}
      </mark>
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: snippet parts are static per result.
      <span key={i}>{part.text}</span>
    ),
  )
}

/** The book page's list of text matches under its contents, each linking to the page it's on. */
export function TextHits({ hits, paged }: { hits: BookSearchHit[]; paged: boolean }) {
  const { t } = useLingui()
  return (
    <div className="mt-10" aria-live="polite" data-testid="book-text-hits">
      <h3 className="eyebrow text-subtle" data-testid="book-hit-count">
        {t(hitCount(hits.length))}
      </h3>
      <ul className="mt-3 space-y-2">
        {hits.map((hit) => (
          <li key={hit.href}>
            <AppLink
              href={hit.href}
              preload={false}
              data-testid="book-hit"
              data-key={hit.href}
              className="block rounded-2xl border border-line bg-surface p-4 transition hover:border-accent-line"
            >
              <span className="text-[12.5px] font-medium text-accent">
                {t(hitPlace(hit.chapterTitle, hit.page, paged))}
              </span>
              <span className="mt-1 block text-[15px] leading-relaxed break-words text-body">
                <HitSnippet snippet={hit.snippet} markClassName={HIT_MARK_CLASS} />
              </span>
            </AppLink>
          </li>
        ))}
      </ul>
    </div>
  )
}
