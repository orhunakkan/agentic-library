import { Trans, useLingui } from '@lingui/react/macro'
import { LoaderCircle, Search, X } from 'lucide-react'
import { type FormEvent, type RefObject, useEffect, useId, useRef, useState } from 'react'
import { BookCover } from '~/client/components/BookCover'
import { cn } from '~/client/lib/cn'
import { privateCover } from '~/shared/content/private-book'
import { type Applied, applyMatch, type LookupMatch, lookup } from './details-client'
import { LOOKUP_PROBLEMS, matchesMessage, SITE_NAMES } from './lookup-problems'

const field =
  'mt-2 h-12 w-full rounded-xl border border-line bg-page px-4 text-[16px] text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15'
const button =
  'inline-flex h-11 items-center justify-center gap-2 rounded-xl px-4 text-[14.5px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-60'

/** The id the match's own site knows it by; the two sites' ids never look alike. */
const idOf = (match: LookupMatch) => (match.source === 'open-library' ? match.work : match.volume)

/** The request fields identifying a chosen lookup match for its source site. */
const matchPayload = (match: LookupMatch) =>
  match.source === 'open-library'
    ? { source: match.source, work: match.work, coverId: match.coverId }
    : { source: match.source, volume: match.volume }

export interface LookupBook {
  id: string
  title: string
  author: string
  isbn: string | null
}

/** Manages lookup search inputs, match results, selection toggles, and applying a chosen match. */
function useBookLookup(book: LookupBook, onApplied: (applied: Applied) => void) {
  const { t } = useLingui()
  const [title, setTitle] = useState(book.title)
  const [author, setAuthor] = useState(book.author)
  const [isbn, setIsbn] = useState(book.isbn ?? '')
  const [useCover, setUseCover] = useState(true)
  const [useDescription, setUseDescription] = useState(true)
  const [searching, setSearching] = useState(false)
  const [applying, setApplying] = useState<string | null>(null)
  const [matches, setMatches] = useState<LookupMatch[] | null>(null)
  const [status, setStatus] = useState('')

  async function search(event: FormEvent) {
    event.preventDefault()
    if (searching) return
    if (!title.trim() && !isbn.trim()) {
      setStatus(t(LOOKUP_PROBLEMS.invalid))
      return
    }
    setSearching(true)
    setStatus('')
    const found = await lookup({ book: book.id, title, author, isbn })
    setSearching(false)
    if (!found.ok) {
      setStatus(t(LOOKUP_PROBLEMS[found.problem]))
      return
    }
    setMatches(found.value)
    setStatus(t(matchesMessage(found.value.length)))
  }

  async function apply(match: LookupMatch) {
    if (applying) return
    setApplying(idOf(match))
    setStatus('')
    const applied = await applyMatch(book.id, { ...matchPayload(match), useCover, useDescription })
    setApplying(null)
    if (!applied.ok) {
      setStatus(t(LOOKUP_PROBLEMS[applied.problem]))
      return
    }
    if (applied.value.coverProblem) setStatus(t(LOOKUP_PROBLEMS[applied.value.coverProblem]))
    onApplied(applied.value)
  }

  return {
    title,
    setTitle,
    author,
    setAuthor,
    isbn,
    setIsbn,
    useCover,
    setUseCover,
    useDescription,
    setUseDescription,
    searching,
    applying,
    matches,
    status,
    search,
    apply,
  }
}

export function LookupPanel({
  book,
  onApplied,
  onClose,
}: {
  book: LookupBook
  onApplied: (applied: Applied) => void
  onClose: () => void
}) {
  const { t } = useLingui()
  const id = useId()
  const titleField = useRef<HTMLInputElement>(null)
  const {
    title,
    setTitle,
    author,
    setAuthor,
    isbn,
    setIsbn,
    useCover,
    setUseCover,
    useDescription,
    setUseDescription,
    searching,
    applying,
    matches,
    status,
    search,
    apply,
  } = useBookLookup(book, onApplied)

  useEffect(() => titleField.current?.focus(), [])

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="mt-6 rounded-2xl border border-line bg-page p-4 sm:p-5"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <div className="flex items-start gap-3">
        <h4 id={`${id}-title`} className="min-w-0 flex-1 pt-2.5 text-[15px] font-semibold text-ink">
          <Trans>Find cover and details</Trans>
        </h4>
        <button
          type="button"
          aria-label={t`Close`}
          onClick={onClose}
          data-testid="book-lookup-close"
          className="grid size-11 shrink-0 place-items-center rounded-xl text-muted transition hover:bg-panel hover:text-ink"
        >
          <X className="size-5" aria-hidden />
        </button>
      </div>
      <p className="mt-2 max-w-[68ch] text-[14px] leading-relaxed text-muted">
        <Trans>
          Folio’s server sends the title and author, or the ISBN, below to Open Library to look for matches, and to
          Google Books too if this site is set up to use it. Your browser then shows the covers found from those sites.
          Nothing else about you or your books is sent.
        </Trans>
      </p>

      <LookupForm
        titleRef={titleField}
        title={title}
        author={author}
        isbn={isbn}
        searching={searching}
        onTitleChange={setTitle}
        onAuthorChange={setAuthor}
        onIsbnChange={setIsbn}
        onSubmit={search}
      />

      <div aria-busy={searching || undefined} className="mt-5">
        <p role="status" className="min-h-[1.5em] text-[14px] text-ink" data-testid="book-lookup-status">
          {status}
        </p>
        {matches && matches.length > 0 && (
          <LookupMatches
            matches={matches}
            useCover={useCover}
            useDescription={useDescription}
            applyingId={applying}
            onUseCoverChange={setUseCover}
            onUseDescriptionChange={setUseDescription}
            onApply={(chosen) => void apply(chosen)}
          />
        )}
      </div>
    </section>
  )
}

function LookupMatches({
  matches,
  useCover,
  useDescription,
  applyingId,
  onUseCoverChange,
  onUseDescriptionChange,
  onApply,
}: {
  matches: readonly LookupMatch[]
  useCover: boolean
  useDescription: boolean
  applyingId: string | null
  onUseCoverChange: (checked: boolean) => void
  onUseDescriptionChange: (checked: boolean) => void
  onApply: (match: LookupMatch) => void
}) {
  return (
    <>
      <fieldset className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
        <legend className="sr-only">
          <Trans>What to use from a match</Trans>
        </legend>
        <label className="inline-flex min-h-11 items-center gap-2 text-[14.5px] text-ink">
          <input
            type="checkbox"
            checked={useCover}
            onChange={(event) => onUseCoverChange(event.target.checked)}
            className="size-5 accent-accent"
            data-testid="book-lookup-use-cover"
          />
          <Trans>Use its cover</Trans>
        </label>
        <label className="inline-flex min-h-11 items-center gap-2 text-[14.5px] text-ink">
          <input
            type="checkbox"
            checked={useDescription}
            onChange={(event) => onUseDescriptionChange(event.target.checked)}
            className="size-5 accent-accent"
            data-testid="book-lookup-use-description"
          />
          <Trans>Use its description</Trans>
        </label>
      </fieldset>
      <ul className="mt-3 divide-y divide-line rounded-xl border border-line">
        {matches.map((match) => (
          <MatchRow key={idOf(match)} match={match} applyingId={applyingId} onApply={onApply} />
        ))}
      </ul>
    </>
  )
}

interface LookupFormProps {
  titleRef: RefObject<HTMLInputElement | null>
  title: string
  author: string
  isbn: string
  searching: boolean
  onTitleChange: (value: string) => void
  onAuthorChange: (value: string) => void
  onIsbnChange: (value: string) => void
  onSubmit: (event: FormEvent) => void
}

function LookupForm({
  titleRef,
  title,
  author,
  isbn,
  searching,
  onTitleChange,
  onAuthorChange,
  onIsbnChange,
  onSubmit,
}: LookupFormProps) {
  const { t } = useLingui()
  return (
    <form onSubmit={onSubmit} className="mt-4 grid gap-4 sm:grid-cols-[1fr_1fr_180px_auto] sm:items-end">
      <label className="block text-[14px] font-medium text-ink">
        <Trans>Title</Trans>
        <input
          ref={titleRef}
          value={title}
          maxLength={300}
          onChange={(event) => onTitleChange(event.target.value)}
          className={field}
          data-testid="book-lookup-title"
        />
      </label>
      <label className="block text-[14px] font-medium text-ink">
        <Trans>Author</Trans>
        <input
          value={author}
          maxLength={200}
          onChange={(event) => onAuthorChange(event.target.value)}
          className={field}
          data-testid="book-lookup-author"
        />
      </label>
      <label className="block text-[14px] font-medium text-ink">
        <Trans>ISBN</Trans>
        <input
          value={isbn}
          inputMode="numeric"
          maxLength={40}
          onChange={(event) => onIsbnChange(event.target.value)}
          className={field}
          data-testid="book-lookup-isbn"
        />
      </label>
      <button
        type="submit"
        disabled={searching}
        className={cn(button, 'h-12 bg-accent-fill text-on-accent hover:brightness-105')}
        data-testid="book-lookup-search"
      >
        {searching ? (
          <LoaderCircle className="size-4 animate-spin" aria-hidden />
        ) : (
          <Search className="size-4" aria-hidden />
        )}
        {searching ? t`Searching…` : t`Search`}
      </button>
    </form>
  )
}

function MatchRow({
  match,
  applyingId,
  onApply,
}: {
  match: LookupMatch
  applyingId: string | null
  onApply: (match: LookupMatch) => void
}) {
  const { t } = useLingui()
  const matchTitle = match.title
  const matchId = idOf(match)
  const site = t(SITE_NAMES[match.source])
  const isApplying = applyingId === matchId
  return (
    <li className="flex flex-wrap items-center gap-3 p-3" data-testid="book-lookup-match" data-key={matchId}>
      {match.thumb ? (
        <img
          src={match.thumb}
          alt=""
          width={48}
          height={72}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="aspect-[2/3] w-12 shrink-0 rounded-md bg-surface object-cover"
        />
      ) : (
        <BookCover
          title={match.title}
          author={match.author ?? ''}
          cover={privateCover(match.title)}
          className="w-12 shrink-0 rounded-md"
        />
      )}
      <div className="min-w-0 flex-[1_1_160px] text-[14.5px]">
        <p className="font-semibold break-words text-ink">{match.title}</p>
        <p className="text-muted">{[match.author, match.year].filter(Boolean).join(' · ')}</p>
        <p className="text-[13px] text-subtle">{site}</p>
      </div>
      <button
        type="button"
        onClick={() => onApply(match)}
        disabled={applyingId !== null}
        data-testid="book-lookup-use-match"
        data-key={matchId}
        className={cn(button, 'border border-line bg-surface text-ink hover:border-accent-line hover:bg-panel')}
      >
        {isApplying && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
        {isApplying ? (
          <Trans>
            Applying…
            <span className="sr-only">
              {' '}
              for {matchTitle}, from {site}
            </span>
          </Trans>
        ) : (
          <Trans>
            Use this match
            <span className="sr-only">
              {' '}
              for {matchTitle}, from {site}
            </span>
          </Trans>
        )}
      </button>
    </li>
  )
}
