import { msg } from '@lingui/core/macro'
import { createFileRoute, redirect } from '@tanstack/react-router'
import {
  BookVocabularyPage,
  type CardsNotice,
  VOCABULARY_NOTICES,
  VocabularyBooksPage,
  type VocabularyNotice,
} from '~/client/features/vocabulary/VocabularyPage'
import { getBookVocabulary, getVocabularyBooks } from '~/server/account-functions'
import { handleVocabularyForm } from '~/server/vocabulary/actions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'

interface VocabularySearch {
  book?: string
  status?: VocabularyNotice | CardsNotice
  /** After "Make cards for all": how many cards it made, and the flashcard cap it stopped at. */
  made?: number
  scope?: 'book' | 'user'
}

const NOTICES: readonly (VocabularyNotice | CardsNotice)[] = [...VOCABULARY_NOTICES, 'cards-made', 'quota']
const isCardsNotice = (notice: VocabularyNotice | CardsNotice | undefined): notice is CardsNotice =>
  notice === 'cards-made' || notice === 'quota'

export const Route = createFileRoute('/account/vocabulary/')({
  validateSearch: (search: Record<string, unknown>): VocabularySearch => {
    const made = Number(search.made)
    return {
      book: typeof search.book === 'string' && search.book ? search.book : undefined,
      status: NOTICES.find((n) => n === search.status || n === search.error),
      made: Number.isSafeInteger(made) && made > 0 ? made : undefined,
      scope: search.scope === 'book' || search.scope === 'user' ? search.scope : undefined,
    }
  },
  beforeLoad: ({ context, search }) => {
    const next = search.book ? `/account/vocabulary?book=${search.book}` : '/account/vocabulary'
    if (!context.viewer) throw redirect({ to: '/login', search: { next } })
  },
  loaderDeps: ({ search }) => ({ book: search.book }),
  loader: ({ deps }) => (deps.book ? getBookVocabulary({ data: { book: deps.book } }) : getVocabularyBooks()),
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`Words`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request }) => handleVocabularyForm(request) } },
  component: VocabularyScreen,
})

function VocabularyScreen() {
  const data = Route.useLoaderData()
  const { status, made, scope } = Route.useSearch()
  return data.kind === 'book' ? (
    <BookVocabularyPage
      key={data.book.slug}
      data={data}
      notice={isCardsNotice(status) ? status : undefined}
      made={made}
      scope={scope}
    />
  ) : (
    <VocabularyBooksPage
      books={data.books}
      saveWords={data.saveWords}
      notice={isCardsNotice(status) ? undefined : status}
    />
  )
}
