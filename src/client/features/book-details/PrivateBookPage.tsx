import { useRouter } from '@tanstack/react-router'
import { Archive, ArchiveRestore, Download, FileUp, Headphones, LoaderCircle, Search, Unlink, X } from 'lucide-react'
import { type ReactNode, useId, useMemo, useRef, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { BackLink } from '~/client/components/BackLink'
import { BookCover } from '~/client/components/BookCover'
import { useToast } from '~/client/components/Toast'
import { Button, Notice } from '~/client/features/account/ui'
import { DELETE_NOTE } from '~/client/features/articles/article-messages'
import {
  ChooseImageButton,
  CoverChooser,
  chooserButton,
  coverSourceText,
  IMAGE_PROBLEM_TEXT,
} from '~/client/features/book-details/CoverChooser'
import { drawCover } from '~/client/features/book-details/cover-image'
import { type Applied, uploadCover } from '~/client/features/book-details/details-client'
import { LookupPanel } from '~/client/features/book-details/LookupPanel'
import { appliedText } from '~/client/features/book-details/lookup-problems'
import { useListen } from '~/client/features/book-details/PrivateAudiobookPage'
import type { PageNotice } from '~/client/features/book-details/page-notices'
import { BookJournal } from '~/client/features/book-journal/BookJournal'
import { LanguageField } from '~/client/features/import/LanguageField'
import { type LinkProblem, linkFile, unlinkFile } from '~/client/features/koreader/koreader-client'
import { InBookSearchBox, TextHits } from '~/client/features/library/InBookSearch'
import { seriesHref } from '~/client/features/library/library-view'
import { ReadAloudButton } from '~/client/features/library/ReadAloudButton'
import { StartOrContinue } from '~/client/features/library/StartOrContinue'
import { useInBookSearch } from '~/client/features/library/use-in-book-search'
import { AddToQueue } from '~/client/features/listen-queue/AddToQueue'
import { DownloadButton } from '~/client/features/offline/DownloadButton'
import { BookRating } from '~/client/features/ratings/BookRating'
import { BookStatus } from '~/client/features/reading-status/BookStatus'
import { AddToShelf } from '~/client/features/shelves/AddToShelf'
import { cn } from '~/client/lib/cn'
import { pad2 } from '~/client/lib/format'
import { HUE_CLASSES } from '~/client/lib/hue-classes'
import { useMounted } from '~/client/lib/use-mounted'
import { isMailArticle } from '~/shared/articles/contract'
import { readTimeText } from '~/shared/articles/read-time'
import type { JournalSummaryState } from '~/shared/book-journal/contract'
import type { TextDirection } from '~/shared/content/direction'
import { PRIVATE_SHELF_HUE } from '~/shared/content/hues'
import {
  ARTICLES_HREF,
  type AudiobookPlayer,
  MY_BOOKS_HREF,
  type PrivateBookPage as Page,
  type PrivateBookFact,
  privateBookHref,
} from '~/shared/content/private-book'
import { isBadIsbn } from '~/shared/import/isbn'
import { DESCRIPTION_MAX, PUBLISHER_MAX } from '~/shared/import/limits'
import { SERIES_MAX, SERIES_NUMBER_PATTERN, seriesLine, seriesNumberText } from '~/shared/import/series'
import type { KoreaderState } from '~/shared/koreader/source'
import { matchesQuery } from '~/shared/lib/search'
import type { RatingState } from '~/shared/ratings/ratings'
import type { BookStatusState } from '~/shared/reading-status/status'

/** A book's or an audiobook's page, as its details form takes it: a direction only for a book with pages. */
export type DetailsPage = Omit<Page, 'startHref' | 'toc' | 'audiobook' | 'textDirection'> & {
  textDirection?: TextDirection | null
}

const languageName = (tag: string) => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(tag) ?? tag
  } catch {
    return tag
  }
}

function LocalDate({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} suppressHydrationWarning>
      {new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
    </time>
  )
}

function FactValue({ fact }: { fact: PrivateBookFact }) {
  if (fact.format === 'language') return <>{languageName(fact.value)}</>
  if (fact.format === 'date') return <LocalDate iso={fact.value} />
  return <>{fact.value}</>
}

const link = 'font-semibold text-ink underline decoration-line underline-offset-4 transition hover:decoration-accent'

export function BookHeader({
  page,
  eyebrow,
  titleTestId,
  narrator,
  audiobook,
  editable = true,
  children,
}: {
  page: DetailsPage
  eyebrow: string
  titleTestId: string
  narrator?: string | null
  audiobook?: { title: string; href: string } | null
  /** False on a page opened offline from its copy, which can't save an edit, so it offers none. */
  editable?: boolean
  children: ReactNode
}) {
  const colors = HUE_CLASSES[PRIVATE_SHELF_HUE]
  const first = page.aboutParagraphs[0]
  return (
    <section
      aria-labelledby="book-title"
      className={cn(
        'mt-5 grid gap-8 rounded-[24px] border p-6 md:grid-cols-[220px_1fr] md:p-10 xl:grid-cols-[220px_1fr_260px] xl:items-end xl:gap-10',
        colors.tint,
      )}
    >
      <BookCover
        title={page.title}
        author={page.author}
        cover={page.cover}
        image={page.image}
        priority
        transitionName={`cover-${page.slug}`}
        className="w-[150px] shadow-[0_12px_28px_-14px_rgb(0_0_0/0.6)] md:w-[220px]"
      />
      <div className="min-w-0 self-end">
        <p className={cn('eyebrow', colors.ink)}>{eyebrow}</p>
        <h1
          id="book-title"
          data-testid={titleTestId}
          className="mt-3 font-display text-[clamp(34px,4vw,52px)] leading-[1.05] font-bold tracking-[-0.03em] text-balance break-words text-ink"
        >
          {page.title}
        </h1>
        <p className="mt-2 text-[15px] text-muted">{page.author}</p>
        {page.details.series && (
          <p className="mt-1 text-[15px] text-muted" data-testid="private-book-series">
            <AppLink
              href={seriesHref(page.details.series)}
              className="underline decoration-line underline-offset-4 transition hover:text-ink hover:decoration-accent"
              data-testid="private-book-series-link"
            >
              {seriesLine(page.details.series, page.details.seriesNumber)}
            </AppLink>
          </p>
        )}
        {narrator && <p className="mt-1 text-[15px] text-muted">Read by {narrator}</p>}
        {page.article && <ArticleLine article={page.article} />}
        {first ? (
          <>
            <p className="mt-4 line-clamp-5 max-w-[56ch] text-[16.5px] leading-relaxed break-words text-body">
              {first}
            </p>
            {page.hasMore && (
              <a
                href="#about"
                className={cn('mt-2 inline-block text-[15px]', link)}
                data-testid="private-book-read-more"
              >
                Read more
              </a>
            )}
          </>
        ) : (
          editable && (
            <p className="mt-4 text-[16px] text-subtle">
              No description yet.{' '}
              <a href="#details" className={link} data-testid="private-book-add-description">
                Add one
              </a>
            </p>
          )
        )}
        {children}
      </div>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(120px,1fr))] gap-3 md:col-span-2 xl:col-span-1 xl:grid-cols-1">
        {page.facts.map((fact) => (
          <div
            key={fact.label}
            className="rounded-2xl bg-surface/70 p-5"
            data-testid="private-book-fact"
            data-key={fact.label}
          >
            <dt className="text-[13px] text-subtle">{fact.label}</dt>
            <dd className="mt-1 font-display text-[18px] font-semibold break-words text-ink">
              <FactValue fact={fact} />
            </dd>
          </div>
        ))}
        {audiobook && (
          <div className="rounded-2xl bg-surface/70 p-5" data-testid="private-book-audiobook">
            <dt className="text-[13px] text-subtle">Audiobook</dt>
            <dd className="mt-1 font-display text-[18px] font-semibold break-words text-ink">
              <AppLink href={audiobook.href} data-testid="private-book-audiobook-link" className={link}>
                {audiobook.title}
              </AppLink>
            </dd>
          </div>
        )}
      </dl>
    </section>
  )
}

function ArticleLine({ article }: { article: NonNullable<Page['article']> }) {
  return (
    <p className="mt-1 text-[15px] text-muted" data-testid="article-line">
      From {article.site} · saved <LocalDate iso={article.savedAt} /> · {readTimeText(article.words)}
      {article.archivedAt !== null && ' · archived'}
      {!isMailArticle(article.url) && (
        <>
          {' · '}
          <a
            href={article.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className={link}
            data-testid="article-original"
          >
            Original article
          </a>
        </>
      )}
    </p>
  )
}

/**
 * Archives the article, or moves it back to the inbox: a plain form post that lands on the Articles page with its
 * notice, so it works without JavaScript.
 */
function ArchiveButton({ id, article }: { id: string; article: NonNullable<Page['article']> }) {
  const archived = article.archivedAt !== null
  const Icon = archived ? ArchiveRestore : Archive
  return (
    <form method="post" action={ARTICLES_HREF}>
      <input type="hidden" name="intent" value={archived ? 'unarchive' : 'archive'} />
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        data-testid="article-page-archive"
        className="inline-flex h-12 items-center gap-2 rounded-xl border border-line bg-surface px-5 text-[15px] font-semibold text-ink transition hover:-translate-y-0.5 hover:bg-panel active:scale-[.98]"
      >
        <Icon className="size-[18px]" aria-hidden />
        {archived ? 'Move to inbox' : 'Archive'}
      </button>
    </form>
  )
}

/** Plays the ebook's paired audiobook from where the listener left it; it needs JavaScript, so it waits for it. */
function ListenButton({ audio }: { audio: AudiobookPlayer }) {
  const hydrated = useMounted()
  const { listen } = useListen(audio)
  if (!hydrated) return null
  return (
    <button
      type="button"
      onClick={listen}
      data-testid="private-book-listen"
      className="inline-flex h-12 items-center gap-2 rounded-xl border border-line bg-surface px-5 text-[15px] font-semibold text-ink transition hover:-translate-y-0.5 hover:bg-panel active:scale-[.98]"
    >
      <Headphones className="size-[18px]" aria-hidden />
      Listen
    </button>
  )
}

function Header({ page, rating, status }: { page: Page; rating: RatingState; status: BookStatusState }) {
  return (
    <BookHeader
      page={page}
      eyebrow={page.article ? 'Article' : 'My shelf'}
      titleTestId="private-book-title"
      audiobook={page.audiobook}
    >
      <StartOrContinue slug={page.slug} startHref={page.startHref}>
        <ReadAloudButton slug={page.slug} />
        {page.audiobook && <ListenButton audio={page.audiobook.player} />}
        <AddToShelf slug={page.slug} />
        <AddToQueue book={page.slug} />
        <DownloadButton slug={page.slug} title={page.title} />
        {page.article && <ArchiveButton id={page.id} article={page.article} />}
      </StartOrContinue>
      <BookRating slug={page.slug} rating={rating} />
      {/** An article gets its own read and archive controls, not a book's reading status. */}
      {!page.article && <BookStatus slug={page.slug} status={status} />}
    </BookHeader>
  )
}

export function SectionTitle({ id, children }: { id: string; children: string }) {
  return (
    <div className="flex items-center gap-4">
      <h2 id={id} className="eyebrow text-ink">
        {children}
      </h2>
      <span className="h-px flex-1 bg-line" aria-hidden />
    </div>
  )
}

export function About({ page }: { page: DetailsPage }) {
  if (!page.aboutParagraphs.length) return null
  return (
    <section id="about" aria-labelledby="about-title" className="scroll-mt-[calc(var(--site-nav-h)+24px)]">
      <SectionTitle id="about-title">About this book</SectionTitle>
      <div className="mt-4 max-w-[68ch] space-y-4 text-[16.5px] leading-relaxed break-words text-body">
        {page.aboutParagraphs.map((p, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: paragraphs have no id, and the list only changes as a whole
          <p key={i}>{p}</p>
        ))}
      </div>
      {page.openLibraryUrl && (
        <p className="mt-4 text-[13.5px] text-subtle">
          <a
            href={page.openLibraryUrl}
            rel="noreferrer"
            target="_blank"
            className="text-accent underline underline-offset-2"
            data-testid="private-book-open-library"
          >
            Details from Open Library
          </a>
        </p>
      )}
    </section>
  )
}

function Contents({ page }: { page: Page }) {
  const [query, setQuery] = useState('')
  const chapters = useMemo(() => page.toc.filter((c) => matchesQuery(query, [c.title])), [page.toc, query])
  const trimmed = query.trim()
  const hits = useInBookSearch(page.slug, trimmed)
  return (
    <section aria-labelledby="toc-title">
      <div className="flex flex-wrap items-center gap-4">
        <h2 id="toc-title" className="eyebrow text-ink">
          Contents
        </h2>
        <span className="h-px flex-1 bg-line" aria-hidden />
        <InBookSearchBox query={query} onQuery={setQuery} />
      </div>
      {chapters.length > 0 ? (
        <ol className="mt-4">
          {chapters.map((chapter) => (
            <li key={chapter.href}>
              <AppLink
                href={chapter.href}
                preload={false}
                data-testid="private-book-chapter"
                data-key={chapter.number}
                className="group -mx-3 flex items-baseline gap-5 rounded-xl border-b border-line-soft px-3 py-3.5 transition hover:bg-panel"
              >
                <span className="w-7 shrink-0 text-[14px] text-subtle tabular">{pad2(chapter.number)}</span>
                <span className="min-w-0 font-sans text-[16px] break-words text-ink transition group-hover:text-accent md:text-[17px]">
                  {chapter.title}
                </span>
              </AppLink>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-8 break-words text-muted" data-testid="private-book-no-chapters">
          No chapters match “{trimmed}”.
        </p>
      )}
      {hits && <TextHits hits={hits} paged={false} />}
    </section>
  )
}

const inputClass =
  'mt-2 w-full rounded-xl border border-line bg-page px-4 text-[16px] text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15 aria-[invalid=true]:border-red-500'

/** A series' name and the book's number in it. The pattern is `parseSeriesNumber`'s, so a form posted without JavaScript is checked too. */
function SeriesFields({ details }: { details: DetailsPage['details'] }) {
  return (
    <div className="grid gap-5 sm:grid-cols-[1fr_100px]">
      <label className="block text-[14px] font-medium text-ink">
        Series
        <input
          name="series"
          maxLength={SERIES_MAX}
          defaultValue={details.series ?? ''}
          className={cn(inputClass, 'h-12')}
          data-testid="private-book-details-series"
        />
      </label>
      <label className="block text-[14px] font-medium text-ink">
        Number in series
        <input
          name="series_number"
          inputMode="decimal"
          pattern={SERIES_NUMBER_PATTERN}
          defaultValue={details.seriesNumber === null ? '' : seriesNumberText(details.seriesNumber)}
          className={cn(inputClass, 'h-12 w-[100px]')}
          data-testid="private-book-details-series-number"
        />
      </label>
    </div>
  )
}

/** The book's language, which read aloud and Look up use too, and the way its lines run. */
function ReadingFields({ language, direction }: { language: string; direction: TextDirection | null }) {
  const [tag, setTag] = useState(language)
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <LanguageField
        value={tag}
        onChange={setTag}
        note="Read aloud and Look up use this language too."
        data-testid="private-book-details-language"
      />
      <label className="block text-[14px] font-medium text-ink">
        Text direction
        <select
          name="direction"
          defaultValue={direction ?? 'auto'}
          className={cn(inputClass, 'h-12')}
          data-testid="private-book-details-direction"
        >
          <option value="auto">Automatic, from the language</option>
          <option value="ltr">Left to right</option>
          <option value="rtl">Right to left</option>
        </select>
      </label>
    </div>
  )
}

function DetailsForm({ page }: { page: DetailsPage }) {
  const [description, setDescription] = useState(page.details.description ?? '')
  const [isbn, setIsbn] = useState(page.details.isbn ?? '')
  const badIsbn = isBadIsbn(isbn)
  const nextYear = new Date().getFullYear() + 1
  return (
    <form method="post" className="mt-6 grid gap-5" onSubmit={(e) => badIsbn && e.preventDefault()}>
      <input type="hidden" name="intent" value="details" />
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="block text-[14px] font-medium text-ink">
          Title
          <input
            name="title"
            required
            maxLength={300}
            defaultValue={page.title}
            className={cn(inputClass, 'h-12')}
            data-testid="private-book-details-title"
          />
        </label>
        <label className="block text-[14px] font-medium text-ink">
          Author
          <input
            name="author"
            required
            maxLength={200}
            defaultValue={page.author}
            className={cn(inputClass, 'h-12')}
            data-testid="private-book-details-author"
          />
        </label>
      </div>
      <div>
        <label htmlFor="details-description" className="block text-[14px] font-medium text-ink">
          Description
        </label>
        <textarea
          id="details-description"
          name="description"
          rows={5}
          maxLength={DESCRIPTION_MAX}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          aria-describedby="details-description-count"
          className={cn(inputClass, 'py-3 leading-relaxed')}
          data-testid="private-book-details-description"
        />
        <p
          id="details-description-count"
          className="mt-1 text-[13px] text-muted tabular"
          data-testid="private-book-details-description-count"
        >
          {description.length.toLocaleString('en-GB')} of {DESCRIPTION_MAX.toLocaleString('en-GB')}
        </p>
      </div>
      <div className="grid gap-5 sm:grid-cols-[1fr_1fr_120px]">
        <div>
          <label htmlFor="details-isbn" className="block text-[14px] font-medium text-ink">
            ISBN
          </label>
          <input
            id="details-isbn"
            name="isbn"
            inputMode="numeric"
            value={isbn}
            onChange={(e) => setIsbn(e.target.value)}
            aria-invalid={badIsbn || undefined}
            aria-describedby={badIsbn ? 'details-isbn-error' : undefined}
            className={cn(inputClass, 'h-12')}
            data-testid="private-book-details-isbn"
          />
          {badIsbn && (
            <p
              id="details-isbn-error"
              className="mt-1 text-[13px] text-red-700 dark:text-red-300"
              data-testid="private-book-details-isbn-error"
            >
              Not a valid ISBN.
            </p>
          )}
        </div>
        <label className="block text-[14px] font-medium text-ink">
          Publisher
          <input
            name="publisher"
            maxLength={PUBLISHER_MAX}
            defaultValue={page.details.publisher ?? ''}
            className={cn(inputClass, 'h-12')}
            data-testid="private-book-details-publisher"
          />
        </label>
        <label className="block text-[14px] font-medium text-ink">
          Year
          <input
            name="year"
            inputMode="numeric"
            pattern="[0-9]{1,4}"
            min={1}
            max={nextYear}
            defaultValue={page.details.publishedYear ?? ''}
            className={cn(inputClass, 'h-12')}
            data-testid="private-book-details-year"
          />
        </label>
      </div>
      {page.textDirection !== undefined && <ReadingFields language={page.language} direction={page.textDirection} />}
      {!page.article && <SeriesFields details={page.details} />}
      <div>
        <Button data-testid="private-book-details-save">Save details</Button>
      </div>
    </form>
  )
}

const FAILURE_TEXT = {
  not_found: 'This book isn’t on your shelf any more.',
  signed_out: 'You’ve been signed out. Sign in and try again.',
  unavailable: 'Something went wrong. Try again in a few minutes.',
} as const

export function useCoverActions(page: DetailsPage) {
  const router = useRouter()
  const toast = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [panel, setPanel] = useState(false)
  const findButton = useRef<HTMLButtonElement>(null)

  async function choose(file: File) {
    setError(null)
    setBusy('Saving the cover…')
    const drawn = await drawCover(file)
    if ('problem' in drawn) {
      setBusy(null)
      setError(IMAGE_PROBLEM_TEXT[drawn.problem])
      return
    }
    const saved = await uploadCover(page.id, drawn.blob, 'upload')
    if (!saved.ok) {
      setBusy(null)
      const p = saved.problem
      setError(p === 'small' || p === 'unreadable' ? IMAGE_PROBLEM_TEXT[p] : FAILURE_TEXT[p])
      return
    }
    await router.invalidate()
    setBusy(null)
    toast('Cover saved.')
  }

  function open() {
    setPanel(true)
  }

  function close() {
    setPanel(false)
    requestAnimationFrame(() => findButton.current?.focus())
  }

  async function applied(result: Applied) {
    await router.invalidate()
    if (result.coverProblem) return
    setPanel(false)
    toast(appliedText(result))
    requestAnimationFrame(() => document.getElementById('details-title')?.focus())
  }

  return { busy, error, panel, findButton, choose, open, close, applied }
}

export type CoverActions = ReturnType<typeof useCoverActions>

function FindButton({ actions }: { actions: CoverActions }) {
  return (
    <button
      ref={actions.findButton}
      type="button"
      className={chooserButton}
      aria-expanded={actions.panel}
      onClick={() => (actions.panel ? actions.close() : actions.open())}
      disabled={Boolean(actions.busy)}
      data-testid="book-lookup-open"
    >
      <Search className="size-4" aria-hidden />
      Find cover and details
    </button>
  )
}

export function CoverAndDetails({ page, actions }: { page: DetailsPage; actions: CoverActions | null }) {
  const source =
    page.coverSource === 'open-library' && page.openLibraryUrl ? (
      <a
        href={page.openLibraryUrl}
        rel="noreferrer"
        target="_blank"
        className="underline underline-offset-2"
        data-testid="cover-open-library"
      >
        Cover from Open Library
      </a>
    ) : (
      coverSourceText(page.coverSource)
    )
  return (
    <section id="details" aria-labelledby="details-title" className="scroll-mt-[calc(var(--site-nav-h)+24px)]">
      <h2
        id="details-title"
        tabIndex={-1}
        className="font-display text-[22px] font-bold tracking-[-0.02em] text-ink outline-none"
      >
        Cover and details
      </h2>
      <div className="mt-4 rounded-[22px] border border-line bg-surface p-5 md:p-6">
        <h3 className="text-[15px] font-semibold text-ink">Cover</h3>
        <div className="mt-3">
          <CoverChooser
            title={page.title}
            author={page.author}
            style={page.cover}
            cover={page.image}
            sourceText={source}
            onChoose={actions ? (file) => void actions.choose(file) : undefined}
            busy={actions?.busy}
            error={actions?.error}
          >
            {actions && !page.article && <FindButton actions={actions} />}
            {!actions && (
              <p className="text-[14.5px] font-medium text-ink">
                {page.article
                  ? 'Choosing an image needs JavaScript.'
                  : 'Choosing an image and finding details need JavaScript.'}
              </p>
            )}
            {page.image && (
              <form method="post">
                <input type="hidden" name="intent" value="remove-cover" />
                <button type="submit" className={chooserButton} data-testid="cover-use-generated">
                  <X className="size-4" aria-hidden />
                  Use the generated cover
                </button>
              </form>
            )}
          </CoverChooser>
        </div>
        {actions?.panel && (
          <LookupPanel
            book={{ id: page.id, title: page.title, author: page.author, isbn: page.details.isbn }}
            onApplied={(result) => void actions.applied(result)}
            onClose={actions.close}
          />
        )}
        <h3 className="mt-8 text-[15px] font-semibold text-ink">Details</h3>
        <DetailsForm page={page} />
      </div>
    </section>
  )
}

const LINK_PROBLEM_TEXT: Record<LinkProblem, string> = {
  format: 'Choose the EPUB or PDF file you imported.',
  unreadable: 'That file couldn’t be read. Choose the EPUB or PDF you imported.',
  failed: 'Couldn’t link the file. Try again.',
}

/**
 * Links the book to the EPUB or PDF it was imported from, so KOReader's progress sync finds it: the reader chooses the
 * file again, and the browser reads it and sends only its fingerprints. Shown only to a reader with an e-reader key
 * that can sync.
 */
function KoreaderLink({ bookId, state }: { bookId: string; state: KoreaderState }) {
  const hydrated = useMounted()
  const inputId = useId()
  const [at, setAt] = useState(state.linked ? state.at : null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState('')
  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setProblem(null)
    setDone('')
    try {
      await work()
    } finally {
      setBusy(false)
    }
  }
  const choose = (file: File) =>
    run(async () => {
      const linked = await linkFile(bookId, file)
      if (!linked.ok) return setProblem(LINK_PROBLEM_TEXT[linked.problem])
      setAt(linked.at)
      setDone('Linked. KOReader can find this book now.')
    })
  const remove = () =>
    run(async () => {
      if (!(await unlinkFile(bookId))) return setProblem(LINK_PROBLEM_TEXT.failed)
      setAt(null)
      setDone('Unlinked.')
    })
  return (
    <section aria-labelledby="koreader-title" data-testid="private-book-koreader">
      <SectionTitle id="koreader-title">KOReader</SectionTitle>
      <p className="mt-4 max-w-[68ch] text-[15px] text-ink">
        {at ? (
          <>
            Linked to a file on <LocalDate iso={at} />.
          </>
        ) : (
          'Not linked yet: choose the EPUB or PDF you imported, so KOReader can find this book.'
        )}
      </p>
      <p className="mt-2 max-w-[68ch] text-[14.5px] text-muted">
        KOReader’s progress sync finds a book by its file. The file is read in your browser and isn’t uploaded.
      </p>
      {hydrated ? (
        <div className="mt-4 flex flex-wrap gap-3">
          <span>
            <input
              id={inputId}
              type="file"
              accept=".epub,.pdf,application/epub+zip,application/pdf"
              className="peer sr-only"
              disabled={busy}
              data-testid="private-book-koreader-file"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0]
                e.currentTarget.value = ''
                if (file) void choose(file)
              }}
            />
            <label
              htmlFor={inputId}
              className={cn(
                chooserButton,
                'cursor-pointer peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface',
                busy && 'pointer-events-none opacity-60',
              )}
            >
              {busy ? (
                <LoaderCircle className="size-4 animate-spin" aria-hidden />
              ) : (
                <FileUp className="size-4" aria-hidden />
              )}
              Choose the file
            </label>
          </span>
          {at && (
            <button
              type="button"
              className={chooserButton}
              disabled={busy}
              onClick={() => void remove()}
              data-testid="private-book-koreader-unlink"
            >
              <Unlink className="size-4" aria-hidden />
              Unlink
            </button>
          )}
        </div>
      ) : (
        <p className="mt-4 text-[14.5px] font-medium text-ink">Choosing the file needs JavaScript.</p>
      )}
      <p role="status" className="mt-3 text-[14.5px] text-ink empty:hidden">
        {done}
      </p>
      {problem && (
        <Notice kind="error" data-testid="private-book-koreader-error">
          {problem}
        </Notice>
      )}
    </section>
  )
}

const DELETE_TEXT = 'Deleted books are removed at once. Nightly backups keep a copy for up to 14 days.'

const COPY_TEXT = {
  book: 'An EPUB built from the pages Folio keeps, with the cover, pictures, footnotes and maths. It isn’t your original file, which Folio never had.',
  article:
    'An EPUB built from the article as Folio keeps it, with its pictures, footnotes and maths, and the address it was saved from.',
}

/**
 * The book as a file to keep: a plain link the server answers with an EPUB as an attachment, so it works without
 * JavaScript. It has no `download` attribute, which would save a refusal over the hourly limit, or the sign-in page,
 * as a file instead of showing it.
 */
function YourCopy({ page }: { page: DetailsPage }) {
  return (
    <section aria-labelledby="copy-title">
      <SectionTitle id="copy-title">Your copy</SectionTitle>
      <a
        href={`${privateBookHref(page.id)}/epub`}
        data-testid="private-book-epub"
        className={cn(chooserButton, 'mt-4')}
      >
        <Download className="size-4" aria-hidden />
        Download as EPUB
      </a>
      <p className="mt-3 max-w-[68ch] text-[14.5px] text-muted">
        {page.article ? COPY_TEXT.article : COPY_TEXT.book} Highlights and notes aren’t in it: export them from{' '}
        <a href="/account/highlights" className={link}>
          Highlights
        </a>
        .
      </p>
    </section>
  )
}

export function DeleteBook({ page, text }: { page: DetailsPage; text?: string }) {
  const article = Boolean(page.article)
  return (
    <section aria-labelledby="delete-title" className="mt-12">
      <SectionTitle id="delete-title">{article ? 'Delete this article' : 'Delete this book'}</SectionTitle>
      <form method="post" action={article ? ARTICLES_HREF : MY_BOOKS_HREF} className="mt-4">
        <input type="hidden" name="intent" value="delete" />
        <input type="hidden" name="id" value={page.id} />
        <Button variant="danger" data-testid="private-book-delete">
          Delete<span className="sr-only"> {page.title}</span>
        </Button>
      </form>
      <p className="mt-4 text-[13.5px] text-muted">{text ?? (article ? DELETE_NOTE : DELETE_TEXT)}</p>
    </section>
  )
}

export function CoverPrompt({ actions }: { actions: CoverActions }) {
  const [dismissed, setDismissed] = useState(false)
  if (dismissed) return null
  return (
    <aside
      aria-label="No cover yet"
      data-testid="cover-prompt"
      className="mt-8 flex flex-wrap items-center gap-4 rounded-[22px] border border-line bg-surface p-5"
    >
      <p className="min-w-0 flex-[1_1_200px] text-[15px] font-medium text-ink">This book has no cover yet.</p>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className={chooserButton}
          data-testid="cover-prompt-find"
          onClick={() => {
            actions.open()
            requestAnimationFrame(() => document.getElementById('details')?.scrollIntoView({ block: 'start' }))
          }}
        >
          <Search className="size-4" aria-hidden />
          Find cover and details
        </button>
        <ChooseImageButton onChoose={(file) => void actions.choose(file)} busy={actions.busy} />
      </div>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        data-testid="cover-prompt-dismiss"
        className="ml-auto inline-flex h-11 items-center rounded-xl px-3 text-[14px] font-medium text-muted transition hover:bg-panel hover:text-ink"
      >
        Not now
      </button>
    </aside>
  )
}

export function PrivateBookPage({
  page,
  notices,
  rating,
  status,
  journal,
  koreader,
}: {
  page: Page
  notices: PageNotice[]
  rating: RatingState
  status: BookStatusState
  journal: JournalSummaryState
  /** Whether the reader can sync with KOReader, and when this book was linked to its file. */
  koreader: KoreaderState
}) {
  const hydrated = useMounted()
  const actions = useCoverActions(page)
  return (
    <main id="main" className="page-wrap pt-7" style={{ paddingBottom: 'var(--player-h)' }}>
      {page.article ? (
        <BackLink href={ARTICLES_HREF} label="Articles" />
      ) : (
        <BackLink href={MY_BOOKS_HREF} label="My books" />
      )}
      {notices.map((n) => (
        <Notice key={n.text} kind={n.kind} data-testid={n.testId}>
          {n.text}
        </Notice>
      ))}
      <Header page={page} rating={rating} status={status} />
      {hydrated && !page.image && !page.article && <CoverPrompt actions={actions} />}
      <div className="grid gap-12 py-12">
        <About page={page} />
        <BookJournal slug={page.slug} journal={journal} />
        <Contents page={page} />
        <CoverAndDetails page={page} actions={hydrated ? actions : null} />
        <YourCopy page={page} />
        {koreader.enabled && !page.article && <KoreaderLink bookId={page.id} state={koreader} />}
      </div>
      <DeleteBook page={page} />
    </main>
  )
}
