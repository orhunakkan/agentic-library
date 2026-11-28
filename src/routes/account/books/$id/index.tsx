import { createFileRoute, redirect } from '@tanstack/react-router'
import { PrivateAudiobookPage } from '~/client/features/book-details/PrivateAudiobookPage'
import { PrivateBookPage } from '~/client/features/book-details/PrivateBookPage'
import { bookSearch, noticesFor } from '~/client/features/book-details/page-notices'
import { getPrivateBookPage } from '~/server/account-functions'
import { handleBookForm } from '~/server/book-details/actions'
import { SITE_NAME } from '~/shared/lib/site'

export const Route = createFileRoute('/account/books/$id/')({
  validateSearch: bookSearch,
  beforeLoad: ({ context, params }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: `/account/books/${params.id}` } })
  },
  loader: ({ params }) => getPrivateBookPage({ data: { id: params.id } }),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.page.title ?? 'My book'} | ${SITE_NAME}` }, { name: 'robots', content: 'noindex' }],
  }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request, params }) => handleBookForm(request, params.id) } },
  component: BookScreen,
})

function BookScreen() {
  const data = Route.useLoaderData()
  const search = Route.useSearch()
  if (data.format === 'audio')
    return <PrivateAudiobookPage page={data.page} notices={noticesFor(search, true)} rating={data.rating} />
  return <PrivateBookPage page={data.page} notices={noticesFor(search, false)} rating={data.rating} />
}
