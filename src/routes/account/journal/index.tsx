import { createFileRoute, redirect } from '@tanstack/react-router'
import { Notice } from '~/client/features/account/ui'
import { JournalPage } from '~/client/features/book-journal/JournalPage'
import { getJournalPage } from '~/server/account-functions'
import { handleJournalForm } from '~/server/book-journal/actions'
import { BOOK_NOTE_MAX, ENTRY_MAX, MAX_ENTRIES_PER_BOOK, MAX_ENTRIES_PER_USER } from '~/shared/book-journal/limits'
import { SITE_NAME } from '~/shared/lib/site'

const STATUSES = ['note-saved', 'added', 'saved', 'deleted'] as const
const ERRORS = ['invalid', 'quota', 'missing', 'unavailable'] as const

interface JournalSearch {
  book?: string
  status?: (typeof STATUSES)[number]
  error?: (typeof ERRORS)[number]
}

const STATUS_TEXT: Record<NonNullable<JournalSearch['status']>, string> = {
  'note-saved': 'Book note saved.',
  added: 'Entry added.',
  saved: 'Entry saved.',
  deleted: 'Entry deleted.',
}

const n = (value: number) => value.toLocaleString('en-US')

const ERROR_TEXT: Record<NonNullable<JournalSearch['error']>, string> = {
  invalid: `That wasn’t saved. A book note can be up to ${n(BOOK_NOTE_MAX)} characters, and an entry needs some text, up to ${n(ENTRY_MAX)}, and a day no later than tomorrow.`,
  quota: `Your journal can’t hold more entries: a book takes ${n(MAX_ENTRIES_PER_BOOK)} and your journal ${n(MAX_ENTRIES_PER_USER)}. Delete some to add more.`,
  missing: 'That book or entry wasn’t found. It may have been deleted already.',
  unavailable: 'Something went wrong. Try again in a few minutes.',
}

export const Route = createFileRoute('/account/journal/')({
  validateSearch: (search: Record<string, unknown>): JournalSearch => ({
    book: typeof search.book === 'string' && search.book ? search.book : undefined,
    status: STATUSES.find((s) => s === search.status),
    error: ERRORS.find((e) => e === search.error),
  }),
  beforeLoad: ({ context, search }) => {
    const next = search.book ? `/account/journal?book=${search.book}` : '/account/journal'
    if (!context.viewer) throw redirect({ to: '/login', search: { next } })
  },
  loaderDeps: ({ search: { book } }) => ({ book }),
  loader: ({ deps }) => getJournalPage({ data: deps }),
  head: () => ({ meta: [{ title: `Journal | ${SITE_NAME}` }, { name: 'robots', content: 'noindex' }] }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request }) => handleJournalForm(request) } },
  component: JournalScreen,
})

function JournalScreen() {
  const state = Route.useLoaderData()
  const { status, error } = Route.useSearch()
  const notices = (
    <>
      {status && (
        <Notice kind="success" data-testid="journal-saved">
          {STATUS_TEXT[status]}
        </Notice>
      )}
      {error && (
        <Notice kind="error" data-testid="journal-error">
          {ERROR_TEXT[error]}
        </Notice>
      )}
    </>
  )
  return <JournalPage state={state} notices={notices} />
}
