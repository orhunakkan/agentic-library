import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { Notice } from '~/client/features/account/ui'
import { JournalPage } from '~/client/features/book-journal/JournalPage'
import { getJournalPage } from '~/server/account-functions'
import { handleJournalForm } from '~/server/book-journal/actions'
import { BOOK_NOTE_MAX, ENTRY_MAX, MAX_ENTRIES_PER_BOOK, MAX_ENTRIES_PER_USER } from '~/shared/book-journal/limits'
import { pageI18n } from '~/shared/i18n/catalogs'
import { formatNumber } from '~/shared/i18n/intl-format'
import { SITE_NAME } from '~/shared/lib/site'

const STATUSES = ['note-saved', 'added', 'saved', 'deleted'] as const
const ERRORS = ['invalid', 'quota', 'missing', 'unavailable'] as const

interface JournalSearch {
  book?: string
  status?: (typeof STATUSES)[number]
  error?: (typeof ERRORS)[number]
}

const STATUS_MESSAGES: Record<NonNullable<JournalSearch['status']>, MessageDescriptor> = {
  'note-saved': msg`Book note saved.`,
  added: msg`Entry added.`,
  saved: msg`Entry saved.`,
  deleted: msg`Entry deleted.`,
}

/** Why a form wasn't saved, with the journal's limits written for `locale`. */
function errorMessage(error: NonNullable<JournalSearch['error']>, locale: string): MessageDescriptor {
  const count = (value: number) => formatNumber(locale, value)
  switch (error) {
    case 'invalid': {
      const noteMax = count(BOOK_NOTE_MAX)
      const entryMax = count(ENTRY_MAX)
      return msg`That wasn’t saved. A book note can be up to ${noteMax} characters, and an entry needs some text, up to ${entryMax}, and a day no later than tomorrow.`
    }
    case 'quota': {
      const perBook = count(MAX_ENTRIES_PER_BOOK)
      const perReader = count(MAX_ENTRIES_PER_USER)
      return msg`Your journal can’t hold more entries: a book takes ${perBook} and your journal ${perReader}. Delete some to add more.`
    }
    case 'missing':
      return msg`That book or entry wasn’t found. It may have been deleted already.`
    case 'unavailable':
      return msg`Something went wrong. Try again in a few minutes.`
  }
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
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`Journal`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request }) => handleJournalForm(request) } },
  component: JournalScreen,
})

function JournalScreen() {
  const { t, i18n } = useLingui()
  const state = Route.useLoaderData()
  const { status, error } = Route.useSearch()
  const notices = (
    <>
      {status && (
        <Notice kind="success" data-testid="journal-saved">
          {t(STATUS_MESSAGES[status])}
        </Notice>
      )}
      {error && (
        <Notice kind="error" data-testid="journal-error">
          {t(errorMessage(error, i18n.locale))}
        </Notice>
      )}
    </>
  )
  return <JournalPage state={state} notices={notices} />
}
