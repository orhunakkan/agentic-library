import { Trans, useLingui } from '@lingui/react/macro'
import { LoaderCircle, Search } from 'lucide-react'
import { type FormEvent, useId, useRef, useState } from 'react'
import { Button, mutedText, Notice, Section } from '~/client/features/account/ui'
import {
  GUTENBERG_QUERY_MAX,
  GUTENBERG_QUERY_MIN,
  type GutenbergBook,
  type GutenbergSearchAnswer,
} from '~/shared/gutenberg/contract'
import { fetchGutenbergFile, type GutenbergProblem, gutenbergProblemText, searchGutenberg } from './gutenberg-client'

/** The results shown: every page fetched so far for the words searched, and whether Gutenberg has another. */
interface Found {
  query: string
  page: number
  books: GutenbergBook[]
  next: boolean
}

/**
 * The books page's search of Project Gutenberg's free public-domain books. Import fetches the book through Folio's
 * server and hands the file to the importer, which reviews and saves it like any file the reader picks. No covers are
 * shown: Gutenberg's cover images would send the reader's browser to gutenberg.org.
 */
export function FreeBooks({
  onFile,
  importBlocked,
}: {
  onFile: (file: File, key: string) => void
  /** Why no book can be imported just now, such as a save under way or a full library; Import is off while set. */
  importBlocked?: string
}) {
  const { t } = useLingui()
  const fieldId = useId()
  const [handed, setHanded] = useState<string | null>(null)
  const [found, setFound] = useState<Found | null>(null)
  const [searching, setSearching] = useState(false)
  const [fetching, setFetching] = useState<number | null>(null)
  const [problem, setProblem] = useState<GutenbergProblem | null>(null)
  const handedOver = useRef(0)

  async function load(query: string, page: number, before: Found | null) {
    setSearching(true)
    setProblem(null)
    setHanded(null)
    const result = await searchGutenberg(query, page)
    setSearching(false)
    if (!result.ok) return setProblem(result.problem)
    setFound(more(before, query, page, result.value))
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const query = String(new FormData(event.currentTarget).get('query') ?? '').trim()
    if (query.length < GUTENBERG_QUERY_MIN || query.length > GUTENBERG_QUERY_MAX) return setProblem({ code: 'invalid' })
    void load(query, 1, null)
  }

  async function take(book: GutenbergBook) {
    setFetching(book.id)
    setProblem(null)
    setHanded(null)
    const file = await fetchGutenbergFile(book.id)
    setFetching(null)
    if (!(file instanceof File)) return setProblem(file)
    handedOver.current += 1
    onFile(file, `gutenberg-${book.id}-${handedOver.current}`)
    setHanded(book.title)
  }

  function statusText() {
    if (searching) return t`Searching…`
    if (handed) return t`${handed} is open for review under Import a book.`
    return ''
  }

  return (
    <Section id="free-books" title={t`Free public-domain books`}>
      <p className={mutedText}>
        <Trans>
          Search Project Gutenberg’s free public-domain books and import one into your library. Like any book you
          import, it’s private to your account.
        </Trans>
      </p>
      <search className="mt-5 block">
        <form className="flex flex-wrap items-end gap-3" data-testid="free-books-search" onSubmit={submit}>
          <div className="min-w-0 flex-[1_1_240px]">
            <label htmlFor={fieldId} className="block text-[14px] font-medium text-ink">
              <Trans>Title or author</Trans>
            </label>
            <input
              id={fieldId}
              name="query"
              type="search"
              maxLength={GUTENBERG_QUERY_MAX}
              autoComplete="off"
              className="mt-2 h-12 w-full rounded-xl border border-line bg-page px-4 text-[16px] text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15"
              data-testid="free-books-query"
            />
          </div>
          <Button variant="secondary" disabled={searching} data-testid="free-books-submit">
            <Search className="size-4" aria-hidden />
            <Trans>Search</Trans>
          </Button>
        </form>
      </search>

      <p role="status" className="mt-3 min-h-5 text-[14px] text-muted" data-testid="free-books-status">
        {statusText()}
      </p>

      {problem && (
        <Notice kind="error" data-testid="free-books-error">
          {t(gutenbergProblemText(problem))}
        </Notice>
      )}

      {found && (
        <FreeBookResults
          found={found}
          searching={searching}
          fetching={fetching}
          importBlocked={importBlocked}
          onImport={(book) => void take(book)}
          onMore={() => void load(found.query, found.page + 1, found)}
        />
      )}
    </Section>
  )
}

function FreeBookResults({
  found,
  searching,
  fetching,
  importBlocked,
  onImport,
  onMore,
}: {
  found: Found
  searching: boolean
  fetching: number | null
  importBlocked?: string
  onImport: (book: GutenbergBook) => void
  onMore: () => void
}) {
  const blockedId = useId()
  return (
    <>
      {found.books.length === 0 ? (
        <p className="mt-4 text-[14.5px] text-muted" data-testid="free-books-none">
          <Trans>No books found.</Trans>
        </p>
      ) : (
        <>
          {importBlocked && (
            <p id={blockedId} className="mt-4 text-[14.5px] font-medium text-ink" data-testid="free-books-blocked">
              {importBlocked}
            </p>
          )}
          <ul className="mt-4 divide-y divide-line">
            {found.books.map((book) => (
              <li
                key={book.id}
                className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0"
                data-testid="free-books-result"
                data-key={book.id}
              >
                <div className="min-w-0 flex-[1_1_200px] text-[14.5px]">
                  <p className="font-medium break-words text-ink">{book.title}</p>
                  {book.author && <p className="break-words text-muted">{book.author}</p>}
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={fetching !== null || importBlocked !== undefined}
                  aria-describedby={importBlocked ? blockedId : undefined}
                  onClick={() => onImport(book)}
                  data-testid="free-books-import"
                  data-key={book.id}
                >
                  <ImportLabel title={book.title} fetching={fetching === book.id} />
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}

      {found.next && (
        <Button
          type="button"
          variant="secondary"
          className="mt-4"
          disabled={searching}
          onClick={onMore}
          data-testid="free-books-more"
        >
          <Trans>More results</Trans>
        </Button>
      )}
    </>
  )
}

/** The results after a page arrives: added under the ones before for the same search, or in their place for a new one. */
function more(before: Found | null, query: string, page: number, answer: GutenbergSearchAnswer): Found {
  const earlier = before && page > 1 ? before.books : []
  const seen = new Set(earlier.map((b) => b.id))
  return { query, page, books: [...earlier, ...answer.books.filter((b) => !seen.has(b.id))], next: answer.next }
}

/** A result's Import button's words, with the book's title for assistive tech, or what it says while fetching. */
function ImportLabel({ title, fetching }: { title: string; fetching: boolean }) {
  if (!fetching)
    return (
      <Trans>
        Import<span className="sr-only"> {title}</span>
      </Trans>
    )
  return (
    <>
      <LoaderCircle className="size-4 animate-spin" aria-hidden />
      <Trans>
        Fetching…<span className="sr-only"> {title}</span>
      </Trans>
    </>
  )
}
