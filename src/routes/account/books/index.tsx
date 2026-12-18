import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, redirect, type UseNavigateResult, useNavigate, useRouter } from '@tanstack/react-router'
import { BookOpen, Headphones } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { BookCover } from '~/client/components/BookCover'
import { AccountPage, Button, DateTime, Notice, Section } from '~/client/features/account/ui'
import { lengthMessage } from '~/client/features/book-details/book-facts'
import { OfferCard } from '~/client/features/book-details/OfferCard'
import { OFFER_DISMISSED, OFFER_GONE, OFFER_USED } from '~/client/features/book-details/page-notices'
import { TitleLookupSetting } from '~/client/features/book-details/TitleLookupSetting'
import { FreeBooks } from '~/client/features/gutenberg/FreeBooks'
import { bookQuotaText } from '~/client/features/import/import-problems'
import type { CoverRefusal } from '~/client/features/import/private-book-save'
import { takeSharedFile } from '~/client/features/import/shared-files'
import { MailFiles } from '~/client/features/mail-in/MailFiles'
import { discardMailItem } from '~/client/features/mail-in/mail-client'
import { forgetUnlistedCopies } from '~/client/features/offline/reconcile'
import { OrganiseLink } from '~/client/features/organise/OrganiseLinks'
import { useMounted } from '~/client/lib/use-mounted'
import { getMyBooksPage } from '~/server/account-functions'
import { handleBooksForm } from '~/server/book-actions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { formatCount } from '~/shared/i18n/intl-format'
import type { FilledField } from '~/shared/import/details'
import { SITE_NAME } from '~/shared/lib/site'
import { SHARED_TOO_LARGE } from '~/shared/share/stash'
import { isUuid } from '~/shared/uuid'

const BookImporter = lazy(() =>
  import('~/client/features/import/BookImporter').then((m) => ({ default: m.BookImporter })),
)

const STATUSES = [
  'imported',
  'deleted',
  'title-lookup-on',
  'title-lookup-off',
  'offer-used',
  'offer-dismissed',
] as const
const ERRORS = ['missing', 'invalid', 'offer-gone', 'unavailable'] as const

interface BooksSearch {
  status?: (typeof STATUSES)[number]
  error?: (typeof ERRORS)[number]
  /** A book file shared to Folio: the id the service worker kept it under, or `too-large` when it kept none. */
  shared?: string
}

/** What the importer is handed from a share, once the shared file has been taken from where it was kept. */
type SharedPick = { file: File } | { problem: 'gone' | 'too-large' }

const ERROR_TEXT: Record<NonNullable<BooksSearch['error']>, MessageDescriptor> = {
  missing: msg`That book wasn’t found. It may have been deleted already.`,
  invalid: msg`That request wasn’t understood. Try again.`,
  'offer-gone': OFFER_GONE,
  unavailable: msg`Something went wrong. Try again in a few minutes.`,
}

const STATUS_NOTICES: Record<NonNullable<BooksSearch['status']>, { text: MessageDescriptor; testId: string }> = {
  imported: { text: msg`Book imported. It’s on your shelf.`, testId: 'my-books-imported' },
  deleted: { text: msg`Book deleted.`, testId: 'my-books-deleted' },
  'title-lookup-on': {
    text: msg`New books will be looked up by title and author.`,
    testId: 'my-books-title-lookup-on',
  },
  'title-lookup-off': {
    text: msg`New books won’t be looked up by title any more.`,
    testId: 'my-books-title-lookup-off',
  },
  'offer-used': { text: OFFER_USED, testId: 'my-books-offer-used' },
  'offer-dismissed': { text: OFFER_DISMISSED, testId: 'my-books-offer-dismissed' },
}

/** Why a free book can't be imported just now: the library is full, or the importer is busy with another book. */
function freeBookBlocked(
  importing: boolean,
  bookCount: number,
  maxBooks: number,
  locale: string,
): MessageDescriptor | undefined {
  if (bookCount >= maxBooks) return bookQuotaText(maxBooks, locale)
  return importing ? msg`Finish the import above first, then choose another book.` : undefined
}

export const Route = createFileRoute('/account/books/')({
  validateSearch: (search: Record<string, unknown>): BooksSearch => ({
    status: STATUSES.find((s) => s === search.status),
    error: ERRORS.find((e) => e === search.error),
    shared:
      typeof search.shared === 'string' && (search.shared === SHARED_TOO_LARGE || isUuid(search.shared))
        ? search.shared
        : undefined,
  }),
  beforeLoad: ({ context, location }) => {
    /** The whole address, so a share's id survives signing in. */
    if (!context.viewer) throw redirect({ to: '/login', search: { next: location.href } })
  },
  loader: () => getMyBooksPage(),
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`My books`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request }) => handleBooksForm(request) } },
  component: BooksScreen,
})

/** A file handed to the importer from this page: a free book, or a book file emailed to the reader. */
interface OfferedFile {
  file: File
  key: string
  mailId?: string
}

/** Takes a one-shot `?shared=` file from Cache Storage once hydrated, stripping the parameter first. */
function useSharedBookPick(
  hydrated: boolean,
  shared: string | undefined,
  navigate: UseNavigateResult<'/account/books/'>,
) {
  const [sharedPick, setSharedPick] = useState<SharedPick | null>(null)
  const shareTaken = useRef(false)
  useEffect(() => {
    if (!hydrated || !shared || shareTaken.current) return
    shareTaken.current = true
    /** First, so leaving the page while a large file is read back can't bring the reader here again. */
    void navigate({ search: ({ shared: _, ...rest }) => rest, replace: true })
    if (shared === SHARED_TOO_LARGE) return setSharedPick({ problem: 'too-large' })
    void takeSharedFile(shared)
      .catch(() => null)
      .then((file) => setSharedPick(file ? { file } : { problem: 'gone' }))
  }, [hydrated, shared, navigate])
  const sharedFile = sharedPick && 'file' in sharedPick ? { file: sharedPick.file, key: 'shared' } : undefined
  const sharedProblem = sharedPick && 'problem' in sharedPick ? sharedPick.problem : undefined
  return { sharedFile, sharedProblem }
}

function BooksScreen() {
  const {
    books,
    articleIds,
    imageBytesUsed,
    audiobooks,
    audioBytesUsed,
    titleLookup,
    googleBooks,
    offers,
    bookCount,
    limits,
    freeBooks,
    mailFiles,
    mailOffer,
  } = Route.useLoaderData()
  const { t, i18n } = useLingui()
  const { status, error, shared } = Route.useSearch()
  const navigate = useNavigate({ from: '/account/books/' })
  const router = useRouter()
  const hydrated = useMounted()
  const { sharedFile, sharedProblem } = useSharedBookPick(hydrated, shared, navigate)
  const [offer, setOffer] = useState<OfferedFile | null>(null)
  const [importing, setImporting] = useState(false)
  const listed = [...books.map((b) => b.id), ...articleIds].join(' ')
  useEffect(() => {
    void forgetUnlistedCopies(listed ? listed.split(' ') : [])
  }, [listed])

  /** Hands a fetched book file to the importer and scrolls it into view. */
  function offerToImporter(next: OfferedFile) {
    setOffer(next)
    document.getElementById('import')?.scrollIntoView({ block: 'start' })
  }

  /** A free book fetched from Project Gutenberg goes to the importer, which the reader is taken to. */
  const offerFreeBook = (file: File, key: string) => offerToImporter({ file, key })

  /** An emailed book file goes to the importer the same way, and leaves the waiting list once it is imported. */
  const offerMailFile = (file: File, mailId: string) =>
    offerToImporter({ file, key: `mail:${mailId}:${Date.now()}`, mailId })

  const freeBlocked = freeBookBlocked(importing, bookCount, limits.books, i18n.locale)

  /** Whether the reader has gone to another page, where a book that finishes importing doesn't take them back. */
  const left = useRef(false)
  useEffect(() => {
    left.current = false
    return () => {
      left.current = true
    }
  }, [])

  const imported = async (id: string, cover?: CoverRefusal, source?: File, filled?: FilledField[]) => {
    if (offer?.mailId && source === offer.file) await discardMailItem(offer.mailId)
    if (left.current) return
    await navigate({
      to: '/account/books/$id',
      params: { id },
      search: { status: 'imported', ...(cover ? { cover } : {}), ...(filled ? { filled: filled.join(',') } : {}) },
    })
  }

  return (
    <AccountPage
      eyebrow={t`Account`}
      title={t`My books`}
      titleTestId="my-books-title"
      lead={t`Import your own EPUB, PDF, Markdown, text, HTML, Word, FictionBook and DRM-free Kindle books, and M4B and MP3 audiobooks, and read or listen to them here.`}
      nav
    >
      {status && (
        <Notice kind="success" data-testid={STATUS_NOTICES[status].testId}>
          {t(STATUS_NOTICES[status].text)}
        </Notice>
      )}
      {error && (
        <Notice kind="error" data-testid="my-books-error">
          {t(ERROR_TEXT[error])}
        </Notice>
      )}

      {hydrated && (
        <MailFiles
          items={mailFiles}
          importBlocked={importing ? t`Finish the import below first, then choose another book.` : undefined}
          onFile={offerMailFile}
        />
      )}

      {offers.length > 0 && <DetailsOffersSection offers={offers} />}

      <ImportSection
        hydrated={hydrated}
        imageBytesUsed={imageBytesUsed}
        audiobooks={audiobooks}
        audioBytesUsed={audioBytesUsed}
        titleLookup={titleLookup}
        bookCount={bookCount}
        limits={limits}
        offered={offer ?? sharedFile}
        initialProblem={sharedProblem}
        mailOffer={mailOffer}
        onImported={imported}
        onQueueDone={() => void router.invalidate()}
        onBusy={setImporting}
      />

      {freeBooks &&
        (hydrated ? (
          <FreeBooks onFile={offerFreeBook} importBlocked={freeBlocked && t(freeBlocked)} />
        ) : (
          <Section id="free-books" title={t`Free public-domain books`}>
            <p className="text-[14.5px] font-medium text-ink" data-testid="free-books-needs-javascript">
              <Trans>Searching needs JavaScript.</Trans>
            </p>
          </Section>
        ))}

      <TitleLookupSetting on={titleLookup} googleBooks={googleBooks} />

      <YourBooksSection books={books} freeBooks={freeBooks} />
    </AccountPage>
  )
}

type BooksPageData = ReturnType<typeof Route.useLoaderData>
type ListedBook = BooksPageData['books'][number]
type DetailsOffer = BooksPageData['offers'][number]

function DetailsOffersSection({ offers }: { offers: readonly DetailsOffer[] }) {
  const { t } = useLingui()
  return (
    <Section id="details-to-check" title={t`Details to check`}>
      <p className="text-[14.5px] leading-relaxed text-muted">
        <Trans>Found by title and author. Nothing about a book changes until you add the details.</Trans>
      </p>
      <ul className="mt-4 divide-y divide-line" data-testid="details-offers">
        {offers.map((each) => (
          <li key={each.book.id} className="py-5 first:pt-0 last:pb-0">
            <OfferCard offer={each} listed />
          </li>
        ))}
      </ul>
    </Section>
  )
}

function ImportSection({
  hydrated,
  imageBytesUsed,
  audiobooks,
  audioBytesUsed,
  titleLookup,
  bookCount,
  limits,
  offered,
  initialProblem,
  mailOffer,
  onImported,
  onQueueDone,
  onBusy,
}: {
  hydrated: boolean
  imageBytesUsed: number
  audiobooks: boolean
  audioBytesUsed: number
  titleLookup: boolean
  bookCount: number
  limits: BooksPageData['limits']
  offered: { file: File; key: string } | undefined
  initialProblem: 'gone' | 'too-large' | undefined
  mailOffer: boolean
  onImported: (id: string, cover?: CoverRefusal, source?: File, filled?: FilledField[]) => Promise<void>
  onQueueDone: () => void
  onBusy: (busy: boolean) => void
}) {
  const { t } = useLingui()
  return (
    <Section id="import" title={t`Import a book`}>
      <p className="text-[14.5px] leading-relaxed text-muted">
        <Trans>Import only books you have the right to read. Imported books are private to your account.</Trans>
      </p>
      {hydrated ? (
        <Suspense
          fallback={
            <p className="mt-4 text-[14.5px] text-muted" data-testid="import-loading">
              <Trans>Loading the importer…</Trans>
            </p>
          }
        >
          <div className="mt-2">
            <BookImporter
              imageBytesUsed={imageBytesUsed}
              audiobooks={audiobooks}
              audioBytesUsed={audioBytesUsed}
              titleLookup={titleLookup}
              bookCount={bookCount}
              limits={limits}
              offered={offered}
              initialProblem={initialProblem}
              onImported={onImported}
              onQueueDone={onQueueDone}
              onBusy={onBusy}
            />
          </div>
        </Suspense>
      ) : (
        <p className="mt-4 text-[14.5px] font-medium text-ink" data-testid="import-needs-javascript">
          <Trans>Importing needs JavaScript.</Trans>
        </p>
      )}
      {mailOffer && (
        <p className="mt-4 text-[14px] text-muted" data-testid="mail-offer">
          <Trans>
            You can also email a book file to your Folio address. Get one on{' '}
            <AppLink
              href="/account/articles"
              data-testid="mail-offer-articles"
              className="font-semibold text-ink underline decoration-line underline-offset-4 transition hover:decoration-accent"
            >
              Articles
            </AppLink>
            .
          </Trans>
        </p>
      )}
    </Section>
  )
}

function YourBooksSection({ books, freeBooks }: { books: readonly ListedBook[]; freeBooks: boolean }) {
  const { t } = useLingui()
  return (
    <Section id="books" title={t`Your books`}>
      {books.length === 0 ? (
        <p className="text-[14.5px] text-muted" data-testid="my-books-empty">
          <Trans>No books yet. Imported books appear here and on your shelf in the Library.</Trans>
          {freeBooks && (
            <>
              {' '}
              <Trans>
                Or{' '}
                <a
                  href="#free-books"
                  data-testid="my-books-free-books"
                  className="font-semibold text-ink underline decoration-line underline-offset-4 transition hover:decoration-accent"
                >
                  find a free public-domain book
                </a>
                .
              </Trans>
            </>
          )}
        </p>
      ) : (
        <>
          <p className="mb-4">
            <OrganiseLink />
          </p>
          <ul className="divide-y divide-line">
            {books.map((book) => (
              <BookRow key={book.id} book={book} />
            ))}
          </ul>
        </>
      )}
      <p className="mt-5 text-[13.5px] text-muted">
        <Trans>Deleted books are removed at once. Nightly backups keep a copy for up to eight months.</Trans>
      </p>
    </Section>
  )
}

/** A book on the list: its cover, title, facts, and the ways to read or listen to it and to delete it. */
function BookRow({ book }: { book: ListedBook }) {
  const { i18n } = useLingui()
  const { title, author } = book
  const chapters = book.chapterCount
  const chapterCount = formatCount(i18n.locale, chapters)
  return (
    <li
      className="flex flex-wrap items-start gap-3 py-3 first:pt-0 last:pb-0"
      data-testid="my-books-row"
      data-key={book.id}
    >
      <BookCover
        title={title}
        author={author}
        cover={book.cover}
        image={book.image}
        className="w-10 shrink-0 rounded-md"
      />
      <div className="min-w-0 flex-[1_1_180px] text-[14.5px]">
        <AppLink
          href={book.href}
          preload={false}
          data-testid="my-books-open"
          data-key={book.id}
          className="font-medium break-words text-ink transition hover:text-accent"
        >
          {title}
        </AppLink>
        <p className="text-muted">
          <Trans>
            {author} · <Plural value={chapters} one={`${chapterCount} chapter`} other={`${chapterCount} chapters`} /> ·
            imported <DateTime iso={book.importedAt} />
          </Trans>
        </p>
        {book.audioMs !== null && <AudioLength ms={book.audioMs} />}
      </div>
      <AppLink
        href={book.readHref}
        preload={false}
        data-testid="my-books-read"
        data-key={book.id}
        className="inline-flex h-12 items-center gap-2 rounded-xl border border-line bg-surface px-5 text-[15px] font-semibold text-ink transition hover:border-accent-line hover:bg-panel"
      >
        {book.audioMs !== null ? (
          <>
            <Headphones className="size-4" aria-hidden />
            <Trans>
              Listen<span className="sr-only"> to {title}</span>
            </Trans>
          </>
        ) : (
          <>
            <BookOpen className="size-4" aria-hidden />
            <Trans>
              Read<span className="sr-only"> {title}</span>
            </Trans>
          </>
        )}
      </AppLink>
      <form method="post" action="/account/books">
        <input type="hidden" name="intent" value="delete" />
        <input type="hidden" name="id" value={book.id} />
        <Button variant="danger" data-testid="my-books-delete" data-key={book.id}>
          <Trans>
            Delete<span className="sr-only"> {title}</span>
          </Trans>
        </Button>
      </form>
    </li>
  )
}

/** An audiobook's length on its row. */
function AudioLength({ ms }: { ms: number }) {
  const { t } = useLingui()
  const length = t(lengthMessage(ms))
  return (
    <p className="text-muted">
      <Trans>Audiobook · {length}</Trans>
    </p>
  )
}
