import { createFileRoute, redirect, useNavigate, useRouter } from '@tanstack/react-router'
import { BookOpen, Headphones } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { BookCover } from '~/client/components/BookCover'
import { AccountPage, Button, DateTime, Notice, Section } from '~/client/features/account/ui'
import { FreeBooks } from '~/client/features/gutenberg/FreeBooks'
import { bookQuotaText } from '~/client/features/import/import-problems'
import type { CoverRefusal } from '~/client/features/import/private-book-save'
import { takeSharedFile } from '~/client/features/import/shared-files'
import { MailFiles } from '~/client/features/mail-in/MailFiles'
import { discardMailItem } from '~/client/features/mail-in/mail-client'
import { forgetUnlistedCopies } from '~/client/features/offline/reconcile'
import { useMounted } from '~/client/lib/use-mounted'
import { getMyBooksPage } from '~/server/account-functions'
import { handleBooksForm } from '~/server/book-actions'
import { formatLength } from '~/shared/audiobooks/chapters'
import { SITE_NAME } from '~/shared/lib/site'
import { SHARED_TOO_LARGE } from '~/shared/share/stash'
import { isUuid } from '~/shared/uuid'

const BookImporter = lazy(() =>
  import('~/client/features/import/BookImporter').then((m) => ({ default: m.BookImporter })),
)

interface BooksSearch {
  status?: 'imported' | 'deleted'
  error?: 'missing' | 'invalid' | 'unavailable'
  /** A book file shared to Folio: the id the service worker kept it under, or `too-large` when it kept none. */
  shared?: string
}

/** What the importer is handed from a share, once the shared file has been taken from where it was kept. */
type SharedPick = { file: File } | { problem: 'gone' | 'too-large' }

const STATUSES = ['imported', 'deleted'] as const
const ERRORS = ['missing', 'invalid', 'unavailable'] as const

const ERROR_TEXT: Record<NonNullable<BooksSearch['error']>, string> = {
  missing: 'That book wasn’t found. It may have been deleted already.',
  invalid: 'That request wasn’t understood. Try again.',
  unavailable: 'Something went wrong. Try again in a few minutes.',
}

/** Why a free book can't be imported just now: the library is full, or the importer is busy with another book. */
function freeBookBlocked(importing: boolean, bookCount: number, maxBooks: number): string | undefined {
  if (bookCount >= maxBooks) return bookQuotaText(maxBooks)
  return importing ? 'Finish the import above first, then choose another book.' : undefined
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
  head: () => ({ meta: [{ title: `My books | ${SITE_NAME}` }, { name: 'robots', content: 'noindex' }] }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request }) => handleBooksForm(request) } },
  component: BooksScreen,
})

function BooksScreen() {
  const {
    books,
    articleIds,
    imageBytesUsed,
    audiobooks,
    audioBytesUsed,
    bookCount,
    limits,
    freeBooks,
    mailFiles,
    mailOffer,
  } = Route.useLoaderData()
  const { status, error, shared } = Route.useSearch()
  const navigate = useNavigate({ from: '/account/books/' })
  const router = useRouter()
  const hydrated = useMounted()
  const [sharedPick, setSharedPick] = useState<SharedPick | null>(null)
  /** A file handed to the importer from this page: a free book, or a book file emailed to the reader. */
  const [offer, setOffer] = useState<{ file: File; key: string; mailId?: string } | null>(null)
  const [importing, setImporting] = useState(false)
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
  const listed = [...books.map((b) => b.id), ...articleIds].join(' ')
  useEffect(() => {
    void forgetUnlistedCopies(listed ? listed.split(' ') : [])
  }, [listed])

  /** A free book fetched from Project Gutenberg goes to the importer, which the reader is taken to. */
  function offerFreeBook(file: File, key: string) {
    setOffer({ file, key })
    document.getElementById('import')?.scrollIntoView({ block: 'start' })
  }

  /** An emailed book file goes to the importer the same way, and leaves the waiting list once it is imported. */
  function offerMailFile(file: File, mailId: string) {
    setOffer({ file, key: `mail:${mailId}:${Date.now()}`, mailId })
    document.getElementById('import')?.scrollIntoView({ block: 'start' })
  }
  const sharedFile = sharedPick && 'file' in sharedPick ? { file: sharedPick.file, key: 'shared' } : undefined

  const imported = async (id: string, cover?: CoverRefusal, source?: File) => {
    if (offer?.mailId && source === offer.file) await discardMailItem(offer.mailId)
    await navigate({
      to: '/account/books/$id',
      params: { id },
      search: { status: 'imported', ...(cover ? { cover } : {}) },
    })
  }

  return (
    <AccountPage
      eyebrow="Account"
      title="My books"
      titleTestId="my-books-title"
      lead="Import your own EPUB, PDF, Markdown, text, HTML, Word and FictionBook books, and M4B and MP3 audiobooks, and read or listen to them here."
      nav
    >
      {status === 'imported' && (
        <Notice kind="success" data-testid="my-books-imported">
          Book imported. It’s on your shelf.
        </Notice>
      )}
      {status === 'deleted' && (
        <Notice kind="success" data-testid="my-books-deleted">
          Book deleted.
        </Notice>
      )}
      {error && (
        <Notice kind="error" data-testid="my-books-error">
          {ERROR_TEXT[error]}
        </Notice>
      )}

      {hydrated && (
        <MailFiles
          items={mailFiles}
          importBlocked={importing ? 'Finish the import below first, then choose another book.' : undefined}
          onFile={offerMailFile}
        />
      )}

      <Section id="import" title="Import a book">
        <p className="text-[14.5px] leading-relaxed text-muted">
          Import only books you have the right to read. Imported books are private to your account.
        </p>
        {hydrated ? (
          <Suspense
            fallback={
              <p className="mt-4 text-[14.5px] text-muted" data-testid="import-loading">
                Loading the importer…
              </p>
            }
          >
            <div className="mt-2">
              <BookImporter
                imageBytesUsed={imageBytesUsed}
                audiobooks={audiobooks}
                audioBytesUsed={audioBytesUsed}
                bookCount={bookCount}
                limits={limits}
                offered={offer ?? sharedFile}
                initialProblem={sharedPick && 'problem' in sharedPick ? sharedPick.problem : undefined}
                onImported={imported}
                onQueueDone={() => void router.invalidate()}
                onBusy={setImporting}
              />
            </div>
          </Suspense>
        ) : (
          <p className="mt-4 text-[14.5px] font-medium text-ink" data-testid="import-needs-javascript">
            Importing needs JavaScript.
          </p>
        )}
        {mailOffer && (
          <p className="mt-4 text-[14px] text-muted" data-testid="mail-offer">
            You can also email a book file to your Folio address. Get one on{' '}
            <AppLink
              href="/account/articles"
              data-testid="mail-offer-articles"
              className="font-semibold text-ink underline decoration-line underline-offset-4 transition hover:decoration-accent"
            >
              Articles
            </AppLink>
            .
          </p>
        )}
      </Section>

      {freeBooks &&
        (hydrated ? (
          <FreeBooks onFile={offerFreeBook} importBlocked={freeBookBlocked(importing, bookCount, limits.books)} />
        ) : (
          <Section id="free-books" title="Free public-domain books">
            <p className="text-[14.5px] font-medium text-ink" data-testid="free-books-needs-javascript">
              Searching needs JavaScript.
            </p>
          </Section>
        ))}

      <Section id="books" title="Your books">
        {books.length === 0 ? (
          <p className="text-[14.5px] text-muted" data-testid="my-books-empty">
            No books yet. Imported books appear here and on your shelf in the Library.
            {freeBooks && (
              <>
                {' '}
                Or{' '}
                <a
                  href="#free-books"
                  data-testid="my-books-free-books"
                  className="font-semibold text-ink underline decoration-line underline-offset-4 transition hover:decoration-accent"
                >
                  find a free public-domain book
                </a>
                .
              </>
            )}
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {books.map((book) => (
              <li
                key={book.id}
                className="flex flex-wrap items-start gap-3 py-3 first:pt-0 last:pb-0"
                data-testid="my-books-row"
                data-key={book.id}
              >
                <BookCover
                  title={book.title}
                  author={book.author}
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
                    {book.title}
                  </AppLink>
                  <p className="text-muted">
                    {book.author} · {book.chapterCount} {book.chapterCount === 1 ? 'chapter' : 'chapters'} · imported{' '}
                    <DateTime iso={book.importedAt} />
                  </p>
                  {book.audioMs !== null && <p className="text-muted">Audiobook · {formatLength(book.audioMs)}</p>}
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
                      Listen<span className="sr-only"> to {book.title}</span>
                    </>
                  ) : (
                    <>
                      <BookOpen className="size-4" aria-hidden />
                      Read<span className="sr-only"> {book.title}</span>
                    </>
                  )}
                </AppLink>
                <form method="post" action="/account/books">
                  <input type="hidden" name="intent" value="delete" />
                  <input type="hidden" name="id" value={book.id} />
                  <Button variant="danger" data-testid="my-books-delete" data-key={book.id}>
                    Delete<span className="sr-only"> {book.title}</span>
                  </Button>
                </form>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-5 text-[13.5px] text-muted">
          Deleted books are removed at once. Nightly backups keep a copy for up to 14 days. Audiobook files aren’t in
          the backups, so keep your own copy.
        </p>
      </Section>
    </AccountPage>
  )
}
