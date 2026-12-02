import { createFileRoute, redirect } from '@tanstack/react-router'
import {
  BookVocabularyPage,
  VOCABULARY_NOTICES,
  VocabularyBooksPage,
  type VocabularyNotice,
} from '~/client/features/vocabulary/VocabularyPage'
import { getBookVocabulary, getVocabularyBooks } from '~/server/account-functions'
import { handleVocabularyForm } from '~/server/vocabulary/actions'
import { SITE_NAME } from '~/shared/lib/site'

interface VocabularySearch {
  book?: string
  status?: VocabularyNotice
}

export const Route = createFileRoute('/account/vocabulary/')({
  validateSearch: (search: Record<string, unknown>): VocabularySearch => ({
    book: typeof search.book === 'string' && search.book ? search.book : undefined,
    status: VOCABULARY_NOTICES.find((n) => n === search.status || n === search.error),
  }),
  beforeLoad: ({ context, search }) => {
    const next = search.book ? `/account/vocabulary?book=${search.book}` : '/account/vocabulary'
    if (!context.viewer) throw redirect({ to: '/login', search: { next } })
  },
  loaderDeps: ({ search }) => ({ book: search.book }),
  loader: ({ deps }) => (deps.book ? getBookVocabulary({ data: { book: deps.book } }) : getVocabularyBooks()),
  head: () => ({ meta: [{ title: `Words | ${SITE_NAME}` }, { name: 'robots', content: 'noindex' }] }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request }) => handleVocabularyForm(request) } },
  component: VocabularyScreen,
})

function VocabularyScreen() {
  const data = Route.useLoaderData()
  const { status } = Route.useSearch()
  return data.kind === 'book' ? (
    <BookVocabularyPage key={data.book.slug} data={data} />
  ) : (
    <VocabularyBooksPage books={data.books} saveWords={data.saveWords} notice={status} />
  )
}
