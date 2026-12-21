import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useRouter, useRouterState } from '@tanstack/react-router'
import { Archive, ArchiveRestore, Download, FileUp, Headphones, Search, Unlink, X } from 'lucide-react'
import { type ReactNode, useMemo, useRef, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { BackLink } from '~/client/components/BackLink'
import { BookCover } from '~/client/components/BookCover'
import { useToast } from '~/client/components/Toast'
import { Button, LocalDate, Notice } from '~/client/features/account/ui'
import { factLabel, factValue, seriesNumberIn } from '~/client/features/book-details/book-facts'
import {
  ChooseFileButton,
  ChooseImageButton,
  CoverChooser,
  chooserButton,
  coverSource,
  IMAGE_PROBLEMS,
} from '~/client/features/book-details/CoverChooser'
import { drawCover } from '~/client/features/book-details/cover-image'
import { type Applied, uploadCover } from '~/client/features/book-details/details-client'
import { LookupPanel } from '~/client/features/book-details/LookupPanel'
import { appliedMessage } from '~/client/features/book-details/lookup-problems'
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
import { SuggestShelves } from '~/client/features/organise/OrganiseLinks'
import { BookRating } from '~/client/features/ratings/BookRating'
import { BookStatus } from '~/client/features/reading-status/BookStatus'
import { AddToShelf } from '~/client/features/shelves/AddToShelf'
import { cn } from '~/client/lib/cn'
import { pad2 } from '~/client/lib/format'
import { HUE_CLASSES } from '~/client/lib/hue-classes'
import { useMounted } from '~/client/lib/use-mounted'
import { isMailArticle } from '~/shared/articles/contract'
import { minutesFor } from '~/shared/articles/read-time'
import type { JournalSummaryState } from '~/shared/book-journal/contract'
import type { DetailsOffer } from '~/shared/content/details-offer'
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
import { formatNumber, inPage } from '~/shared/i18n/intl-format'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { isBadIsbn } from '~/shared/import/isbn'
import { DESCRIPTION_MAX, PUBLISHER_MAX } from '~/shared/import/limits'
import { SERIES_MAX, SERIES_NUMBER_PATTERN, seriesNumberText } from '~/shared/import/series'
import type { KoreaderState } from '~/shared/koreader/source'
import { matchesQuery } from '~/shared/lib/search'
import type { RatingState } from '~/shared/ratings/ratings'
import type { BookStatusState } from '~/shared/reading-status/status'
import { OfferCard } from './OfferCard'
import { SendBook } from './SendBook'

/** A book's or an audiobook's page, as its details form takes it: a direction only for a book with pages. */
export type DetailsPage = Omit<Page, 'startHref' | 'toc' | 'audiobook' | 'textDirection' | 'vertical'> & {
  textDirection?: TextDirection | null
  vertical?: boolean
}

/** A language's name in `locale`, or its tag when `Intl` doesn't know it. */
export const languageName = (tag: string, locale: string) => {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(tag) ?? tag
  } catch {
    return tag
  }
}

function FactValue({ fact }: { fact: PrivateBookFact }) {
  const { t, i18n } = useLingui()
  const locale = intlLocale(i18n.locale)
  if (fact.format === 'language') return <>{inPage(i18n.locale, languageName(fact.value, locale))}</>
  if (fact.format === 'date') return <LocalDate iso={fact.value} />
  const value = factValue(fact, locale, t)
  return <>{typeof value === 'string' ? value : t(value)}</>
}

/** A fact's name, in the page's language when the fact has a key. */
function FactName({ fact }: { fact: PrivateBookFact }) {
  const { t } = useLingui()
  const label = factLabel(fact)
  return <>{typeof label === 'string' ? label : t(label)}</>
}

/** "Book 2 of The Expanse", or "Part of The Expanse" when the book has no number. */
function seriesMessage(name: string, seriesNumber: number | null, locale: string): MessageDescriptor {
  if (seriesNumber === null) return msg`Part of ${name}`
  const number = seriesNumberIn(locale, seriesNumber)
  return msg`Book ${number} of ${name}`
}

const link = 'font-semibold text-ink underline decoration-line underline-offset-4 transition hover:decoration-accent'

interface BookHeaderProps {
  page: DetailsPage
  eyebrow: string
  titleTestId: string
  narrator?: string | null
  audiobook?: { title: string; href: string } | null
  /** False on a page opened offline from its copy, which can't save an edit, so it offers none. */
  editable?: boolean
  children: ReactNode
}

function BookDescription({
  firstParagraph,
  hasMore,
  editable,
}: {
  firstParagraph: string | undefined
  hasMore: boolean
  editable: boolean
}) {
  if (firstParagraph)
    return (
      <>
        <p className="mt-4 line-clamp-5 max-w-[56ch] text-[16.5px] leading-relaxed break-words text-body">
          {firstParagraph}
        </p>
        {hasMore && (
          <a href="#about" className={cn('mt-2 inline-block text-[15px]', link)} data-testid="private-book-read-more">
            <Trans>Read more</Trans>
          </a>
        )}
      </>
    )
  if (!editable) return null
  return (
    <p className="mt-4 text-[16px] text-subtle">
      <Trans>
        No description yet.{' '}
        <a href="#details" className={link} data-testid="private-book-add-description">
          Add one
        </a>
      </Trans>
    </p>
  )
}

function BookFacts({
  facts,
  audiobook,
}: {
  facts: readonly PrivateBookFact[]
  audiobook?: { title: string; href: string } | null
}) {
  return (
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(120px,1fr))] gap-3 md:col-span-2 xl:col-span-1 xl:grid-cols-1">
      {facts.map((fact) => (
        <div
          key={fact.label}
          className="rounded-2xl bg-surface/70 p-5"
          data-testid="private-book-fact"
          data-key={fact.label}
        >
          <dt className="text-[13px] text-subtle">
            <FactName fact={fact} />
          </dt>
          <dd className="mt-1 font-display text-[18px] font-semibold break-words text-ink">
            <FactValue fact={fact} />
          </dd>
        </div>
      ))}
      {audiobook && (
        <div className="rounded-2xl bg-surface/70 p-5" data-testid="private-book-audiobook">
          <dt className="text-[13px] text-subtle">
            <Trans>Audiobook</Trans>
          </dt>
          <dd className="mt-1 font-display text-[18px] font-semibold break-words text-ink">
            <AppLink href={audiobook.href} data-testid="private-book-audiobook-link" className={link}>
              {audiobook.title}
            </AppLink>
          </dd>
        </div>
      )}
    </dl>
  )
}

export function BookHeader({
  page,
  eyebrow,
  titleTestId,
  narrator,
  audiobook,
  editable = true,
  children,
}: BookHeaderProps) {
  const { t, i18n } = useLingui()
  const colors = HUE_CLASSES[PRIVATE_SHELF_HUE]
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
              {t(seriesMessage(page.details.series, page.details.seriesNumber, intlLocale(i18n.locale)))}
            </AppLink>
          </p>
        )}
        {narrator && (
          <p className="mt-1 text-[15px] text-muted">
            <Trans>Read by {narrator}</Trans>
          </p>
        )}
        {page.article && <ArticleLine article={page.article} />}
        <BookDescription firstParagraph={page.aboutParagraphs[0]} hasMore={page.hasMore} editable={editable} />
        {children}
      </div>
      <BookFacts facts={page.facts} audiobook={audiobook} />
    </section>
  )
}

function ArticleLine({ article }: { article: NonNullable<Page['article']> }) {
  const { t } = useLingui()
  /** An emailed article's site is "Email", which the server writes in English. */
  const site = isMailArticle(article.url) ? t`Email` : article.site
  const minutes = minutesFor(article.words)
  return (
    <p className="mt-1 text-[15px] text-muted" data-testid="article-line">
      <Trans>
        From {site} · saved <LocalDate iso={article.savedAt} /> · {minutes} min read
      </Trans>
      {article.archivedAt !== null && ` · ${t`archived`}`}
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
            <Trans>Original article</Trans>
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
        {archived ? <Trans>Move to inbox</Trans> : <Trans>Archive</Trans>}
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
      <Trans>Listen</Trans>
    </button>
  )
}

function Header({ page, rating, status }: { page: Page; rating: RatingState; status: BookStatusState }) {
  const { t } = useLingui()
  return (
    <BookHeader
      page={page}
      eyebrow={page.article ? t`Article` : t`My shelf`}
      titleTestId="private-book-title"
      audiobook={page.audiobook}
    >
      <StartOrContinue slug={page.slug} startHref={page.startHref}>
        <ReadAloudButton slug={page.slug} />
        {page.audiobook && <ListenButton audio={page.audiobook.player} />}
        <AddToShelf slug={page.slug} />
        <SuggestShelves id={page.id} />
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
  const { t } = useLingui()
  if (!page.aboutParagraphs.length) return null
  return (
    <section id="about" aria-labelledby="about-title" className="scroll-mt-[calc(var(--site-nav-h)+24px)]">
      <SectionTitle id="about-title">{t`About this book`}</SectionTitle>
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
            <Trans>Details from Open Library</Trans>
          </a>
        </p>
      )}
    </section>
  )
}

function Contents({ page }: { page: Page }) {
  const { t } = useLingui()
  const [query, setQuery] = useState('')
  const chapters = useMemo(() => page.toc.filter((c) => matchesQuery(query, [c.title])), [page.toc, query])
  const trimmed = query.trim()
  const hits = useInBookSearch(page.slug, trimmed)
  return (
    <section aria-labelledby="toc-title">
      <div className="flex flex-wrap items-center gap-4">
        <h2 id="toc-title" className="eyebrow text-ink">
          <Trans>Contents</Trans>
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
          {t`No chapters match “${trimmed}”.`}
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
        <Trans>Series</Trans>
        <input
          name="series"
          maxLength={SERIES_MAX}
          defaultValue={details.series ?? ''}
          className={cn(inputClass, 'h-12')}
          data-testid="private-book-details-series"
        />
      </label>
      <label className="block text-[14px] font-medium text-ink">
        <Trans>Number in series</Trans>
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
function ReadingFields({ language, direction }: { language: string; direction: TextDirection | 'vertical' | null }) {
  const { t } = useLingui()
  const [tag, setTag] = useState(language)
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <LanguageField
        value={tag}
        onChange={setTag}
        note={t`Read aloud and Look up use this language too.`}
        data-testid="private-book-details-language"
      />
      <label className="block text-[14px] font-medium text-ink">
        <Trans>Text direction</Trans>
        <select
          name="direction"
          defaultValue={direction ?? 'auto'}
          className={cn(inputClass, 'h-12')}
          data-testid="private-book-details-direction"
        >
          <option value="auto">{t`Automatic, from the book and its language`}</option>
          <option value="ltr">{t`Left to right`}</option>
          <option value="rtl">{t`Right to left`}</option>
          <option value="vertical">{t`Vertical, right to left`}</option>
        </select>
      </label>
    </div>
  )
}

function DescriptionField({ initial }: { initial: string | null }) {
  const { i18n } = useLingui()
  const [description, setDescription] = useState(initial ?? '')
  const written = formatNumber(i18n.locale, description.length)
  const max = formatNumber(i18n.locale, DESCRIPTION_MAX)
  return (
    <div>
      <label htmlFor="details-description" className="block text-[14px] font-medium text-ink">
        <Trans>Description</Trans>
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
        <Trans>
          {written} of {max}
        </Trans>
      </p>
    </div>
  )
}

function PublicationFields({
  isbn,
  badIsbn,
  publisher,
  publishedYear,
  onIsbnChange,
}: {
  isbn: string
  badIsbn: boolean
  publisher: string | null
  publishedYear: number | null
  onIsbnChange: (value: string) => void
}) {
  const nextYear = new Date().getFullYear() + 1
  return (
    <div className="grid gap-5 sm:grid-cols-[1fr_1fr_120px]">
      <div>
        <label htmlFor="details-isbn" className="block text-[14px] font-medium text-ink">
          <Trans>ISBN</Trans>
        </label>
        <input
          id="details-isbn"
          name="isbn"
          inputMode="numeric"
          value={isbn}
          onChange={(e) => onIsbnChange(e.target.value)}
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
            <Trans>Not a valid ISBN.</Trans>
          </p>
        )}
      </div>
      <label className="block text-[14px] font-medium text-ink">
        <Trans>Publisher</Trans>
        <input
          name="publisher"
          maxLength={PUBLISHER_MAX}
          defaultValue={publisher ?? ''}
          className={cn(inputClass, 'h-12')}
          data-testid="private-book-details-publisher"
        />
      </label>
      <label className="block text-[14px] font-medium text-ink">
        <Trans>Year</Trans>
        <input
          name="year"
          inputMode="numeric"
          pattern="[0-9]{1,4}"
          min={1}
          max={nextYear}
          defaultValue={publishedYear ?? ''}
          className={cn(inputClass, 'h-12')}
          data-testid="private-book-details-year"
        />
      </label>
    </div>
  )
}

function DetailsForm({ page }: { page: DetailsPage }) {
  const [isbn, setIsbn] = useState(page.details.isbn ?? '')
  const badIsbn = isBadIsbn(isbn)
  return (
    <form method="post" className="mt-6 grid gap-5" onSubmit={(e) => badIsbn && e.preventDefault()}>
      <input type="hidden" name="intent" value="details" />
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="block text-[14px] font-medium text-ink">
          <Trans>Title</Trans>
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
          <Trans>Author</Trans>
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
      <DescriptionField initial={page.details.description} />
      <PublicationFields
        isbn={isbn}
        badIsbn={badIsbn}
        publisher={page.details.publisher}
        publishedYear={page.details.publishedYear}
        onIsbnChange={setIsbn}
      />
      {page.textDirection !== undefined && (
        <ReadingFields language={page.language} direction={page.vertical ? 'vertical' : page.textDirection} />
      )}
      {!page.article && <SeriesFields details={page.details} />}
      <div>
        <Button data-testid="private-book-details-save">
          <Trans>Save details</Trans>
        </Button>
      </div>
    </form>
  )
}

const FAILURES = {
  not_found: msg`This book isn’t on your shelf any more.`,
  signed_out: msg`You’ve been signed out. Sign in and try again.`,
  unavailable: msg`Something went wrong. Try again in a few minutes.`,
} as const

export function useCoverActions(page: DetailsPage) {
  const { t } = useLingui()
  const router = useRouter()
  const toast = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [panel, setPanel] = useState(false)
  const findButton = useRef<HTMLButtonElement>(null)

  async function choose(file: File) {
    setError(null)
    setBusy(t`Saving the cover…`)
    const drawn = await drawCover(file)
    if ('problem' in drawn) {
      setBusy(null)
      setError(t(IMAGE_PROBLEMS[drawn.problem]))
      return
    }
    const saved = await uploadCover(page.id, drawn.blob, 'upload')
    if (!saved.ok) {
      setBusy(null)
      const p = saved.problem
      setError(t(p === 'small' || p === 'unreadable' ? IMAGE_PROBLEMS[p] : FAILURES[p]))
      return
    }
    await router.invalidate()
    setBusy(null)
    toast(t`Cover saved.`)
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
    toast(t(appliedMessage(result)))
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
      <Trans>Find cover and details</Trans>
    </button>
  )
}

/** The book on the site its cover came from: its Open Library work, or Google Books' page for its ISBN. */
function coverSourceUrl({ coverSource, openLibraryUrl, details }: DetailsPage): string | null {
  if (coverSource === 'open-library') return openLibraryUrl
  return coverSource === 'google-books' && details.isbn
    ? `https://books.google.com/books?vid=ISBN${details.isbn}`
    : null
}

export function CoverAndDetails({ page, actions }: { page: DetailsPage; actions: CoverActions | null }) {
  const { t } = useLingui()
  const sourceText = t(coverSource(page.coverSource))
  const sourceUrl = coverSourceUrl(page)
  const source = sourceUrl ? (
    <a
      href={sourceUrl}
      rel="noreferrer"
      target="_blank"
      className="underline underline-offset-2"
      data-testid={`cover-${page.coverSource}`}
    >
      {sourceText}
    </a>
  ) : (
    sourceText
  )
  return (
    <section id="details" aria-labelledby="details-title" className="scroll-mt-[calc(var(--site-nav-h)+24px)]">
      <h2
        id="details-title"
        tabIndex={-1}
        className="font-display text-[22px] font-bold tracking-[-0.02em] text-ink outline-none"
      >
        <Trans>Cover and details</Trans>
      </h2>
      <div className="mt-4 rounded-[22px] border border-line bg-surface p-5 md:p-6">
        <h3 className="text-[15px] font-semibold text-ink">
          <Trans>Cover</Trans>
        </h3>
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
                  ? t`Choosing an image needs JavaScript.`
                  : t`Choosing an image and finding details need JavaScript.`}
              </p>
            )}
            {page.image && (
              <form method="post">
                <input type="hidden" name="intent" value="remove-cover" />
                <button type="submit" className={chooserButton} data-testid="cover-use-generated">
                  <X className="size-4" aria-hidden />
                  <Trans>Use the generated cover</Trans>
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
        <h3 className="mt-8 text-[15px] font-semibold text-ink">
          <Trans>Details</Trans>
        </h3>
        <DetailsForm page={page} />
      </div>
    </section>
  )
}

const LINK_PROBLEMS: Record<LinkProblem, MessageDescriptor> = {
  format: msg`Choose the EPUB or PDF file you imported.`,
  unreadable: msg`That file couldn’t be read. Choose the EPUB or PDF you imported.`,
  failed: msg`Couldn’t link the file. Try again.`,
}

/**
 * Links the book to the EPUB or PDF it was imported from, so KOReader's progress sync finds it: the reader chooses the
 * file again, and the browser reads it and sends only its fingerprints. Shown only to a reader with an e-reader key
 * that can sync.
 */
function KoreaderLink({ bookId, state }: { bookId: string; state: KoreaderState }) {
  const { t } = useLingui()
  const hydrated = useMounted()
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
      if (!linked.ok) return setProblem(t(LINK_PROBLEMS[linked.problem]))
      setAt(linked.at)
      setDone(t`Linked. KOReader can find this book now.`)
    })
  const remove = () =>
    run(async () => {
      if (!(await unlinkFile(bookId))) return setProblem(t(LINK_PROBLEMS.failed))
      setAt(null)
      setDone(t`Unlinked.`)
    })
  return (
    <section aria-labelledby="koreader-title" data-testid="private-book-koreader">
      <SectionTitle id="koreader-title">KOReader</SectionTitle>
      <p className="mt-4 max-w-[68ch] text-[15px] text-ink">
        {at ? (
          <Trans>
            Linked to a file on <LocalDate iso={at} />.
          </Trans>
        ) : (
          t`Not linked yet: choose the EPUB or PDF you imported, so KOReader can find this book.`
        )}
      </p>
      <p className="mt-2 max-w-[68ch] text-[14.5px] text-muted">
        <Trans>
          KOReader’s progress sync finds a book by its file. The file is read in your browser and isn’t uploaded.
        </Trans>
      </p>
      {hydrated ? (
        <div className="mt-4 flex flex-wrap gap-3">
          <ChooseFileButton
            accept=".epub,.pdf,application/epub+zip,application/pdf"
            icon={FileUp}
            busy={busy}
            onChoose={(file) => void choose(file)}
            testId="private-book-koreader-file"
          >
            <Trans>Choose the file</Trans>
          </ChooseFileButton>
          {at && (
            <button
              type="button"
              className={chooserButton}
              disabled={busy}
              onClick={() => void remove()}
              data-testid="private-book-koreader-unlink"
            >
              <Unlink className="size-4" aria-hidden />
              <Trans>Unlink</Trans>
            </button>
          )}
        </div>
      ) : (
        <p className="mt-4 text-[14.5px] font-medium text-ink">
          <Trans>Choosing the file needs JavaScript.</Trans>
        </p>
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

const DELETE_TEXT = msg`Deleted books are removed at once. Nightly backups keep a copy for up to eight months.`
const DELETE_ARTICLE_TEXT = msg`Deleted articles are removed at once. Nightly backups keep a copy for up to eight months.`

/**
 * The book as a file to keep: a plain link the server answers with an EPUB as an attachment, so it works without
 * JavaScript. It has no `download` attribute, which would save a refusal over the hourly limit, or the sign-in page,
 * as a file instead of showing it. Under it are the ways to send the EPUB to a Kindle or Kobo, opened for an address
 * that ends in #send, as an article's card links to.
 */
function YourCopy({ page }: { page: DetailsPage }) {
  const { t } = useLingui()
  const epubHref = `${privateBookHref(page.id)}/epub`
  const hash = useRouterState({ select: (state) => state.location.hash })
  return (
    <section aria-labelledby="copy-title" className="scroll-mt-[calc(var(--site-nav-h)+24px)]">
      <SectionTitle id="copy-title">{t`Your copy`}</SectionTitle>
      <a href={epubHref} data-testid="private-book-epub" className={cn(chooserButton, 'mt-4')}>
        <Download className="size-4" aria-hidden />
        <Trans>Download as EPUB</Trans>
      </a>
      <p className="mt-3 max-w-[68ch] text-[14.5px] text-muted">
        {page.article ? (
          <Trans>
            An EPUB built from the article as Folio keeps it, with its pictures, footnotes and maths, and the address it
            was saved from. Highlights and notes aren’t in it: export them from{' '}
            <a href="/account/highlights" className={link}>
              Highlights
            </a>
            .
          </Trans>
        ) : (
          <Trans>
            An EPUB built from the pages Folio keeps, with the cover, pictures, footnotes and maths. It isn’t your
            original file, which Folio never had. Highlights and notes aren’t in it: export them from{' '}
            <a href="/account/highlights" className={link}>
              Highlights
            </a>
            .
          </Trans>
        )}
      </p>
      <SendBook href={epubHref} article={Boolean(page.article)} opened={hash === 'send'} />
    </section>
  )
}

export function DeleteBook({ page, text }: { page: DetailsPage; text?: MessageDescriptor }) {
  const { t } = useLingui()
  const article = Boolean(page.article)
  const { title } = page
  return (
    <section aria-labelledby="delete-title" className="mt-12">
      <SectionTitle id="delete-title">{article ? t`Delete this article` : t`Delete this book`}</SectionTitle>
      <form method="post" action={article ? ARTICLES_HREF : MY_BOOKS_HREF} className="mt-4">
        <input type="hidden" name="intent" value="delete" />
        <input type="hidden" name="id" value={page.id} />
        <Button variant="danger" data-testid="private-book-delete">
          <Trans>
            Delete<span className="sr-only"> {title}</span>
          </Trans>
        </Button>
      </form>
      <p className="mt-4 text-[13.5px] text-muted">{t(text ?? (article ? DELETE_ARTICLE_TEXT : DELETE_TEXT))}</p>
    </section>
  )
}

export function CoverPrompt({ actions }: { actions: CoverActions }) {
  const { t } = useLingui()
  const [dismissed, setDismissed] = useState(false)
  if (dismissed) return null
  return (
    <aside
      aria-label={t`No cover yet`}
      data-testid="cover-prompt"
      className="mt-8 flex flex-wrap items-center gap-4 rounded-[22px] border border-line bg-surface p-5"
    >
      <p className="min-w-0 flex-[1_1_200px] text-[15px] font-medium text-ink">
        <Trans>This book has no cover yet.</Trans>
      </p>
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
          <Trans>Find cover and details</Trans>
        </button>
        <ChooseImageButton onChoose={(file) => void actions.choose(file)} busy={actions.busy} />
      </div>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        data-testid="cover-prompt-dismiss"
        className="ml-auto inline-flex h-11 items-center rounded-xl px-3 text-[14px] font-medium text-muted transition hover:bg-panel hover:text-ink"
      >
        <Trans>Not now</Trans>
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
  offer,
}: {
  page: Page
  notices: PageNotice[]
  rating: RatingState
  status: BookStatusState
  journal: JournalSummaryState
  /** Whether the reader can sync with KOReader, and when this book was linked to its file. */
  koreader: KoreaderState
  /** A match found by the book's title and author, for the reader to confirm. */
  offer: DetailsOffer | null
}) {
  const { t } = useLingui()
  const hydrated = useMounted()
  const actions = useCoverActions(page)
  return (
    <main id="main" className="page-wrap pt-7" style={{ paddingBottom: 'var(--player-h)' }}>
      {page.article ? (
        <BackLink href={ARTICLES_HREF} label={t`Articles`} />
      ) : (
        <BackLink href={MY_BOOKS_HREF} label={t`My books`} />
      )}
      {notices.map((n) => (
        <Notice key={n.testId} kind={n.kind} data-testid={n.testId}>
          {t(n.message)}
        </Notice>
      ))}
      <Header page={page} rating={rating} status={status} />
      {offer && <OfferCard offer={offer} />}
      {!offer && hydrated && !page.image && !page.article && <CoverPrompt actions={actions} />}
      <div className="grid grid-cols-1 gap-12 py-12">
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
