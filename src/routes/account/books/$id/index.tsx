import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { createFileRoute, type ErrorComponentProps, redirect } from '@tanstack/react-router'
import { useEffect } from 'react'
import { RouteError } from '~/client/components/ErrorPage'
import { NotFound } from '~/client/components/NotFound'
import { PrivateAudiobookPage } from '~/client/features/book-details/PrivateAudiobookPage'
import { PrivateBookPage } from '~/client/features/book-details/PrivateBookPage'
import { bookSearch, noticesFor } from '~/client/features/book-details/page-notices'
import { audiobookPageFromCopy, isAudioOfflineMissing } from '~/client/features/offline/audio-reader'
import { offlineFallback } from '~/client/features/offline/network'
import { OfflineMissingPage } from '~/client/features/offline/OfflineMissingPage'
import { forgetGoneAudioCopy } from '~/client/features/offline/reconcile'
import { getPrivateBookPage } from '~/server/account-functions'
import { handleBookForm } from '~/server/book-details/actions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'

export const Route = createFileRoute('/account/books/$id/')({
  validateSearch: bookSearch,
  beforeLoad: ({ context, params }) => {
    /**
     * Offline there's no viewer to check: the root says so, or the page started from the prerendered app shell, whose
     * context is the prerender's. The loader then opens this device's copy of the audiobook, if it has one.
     */
    if (!context.viewer && !context.offline && !context.shell)
      throw redirect({ to: '/login', search: { next: `/account/books/${params.id}` } })
  },
  loader: async ({ params }) => {
    try {
      return { ...(await getPrivateBookPage({ data: { id: params.id } })), offline: false }
    } catch (error) {
      if (!offlineFallback(error)) throw error
      return audiobookPageFromCopy(params.id)
    }
  },
  head: ({ loaderData, match }) => ({
    meta: [
      { title: `${loaderData?.page.title ?? pageI18n(match.context)._(msg`My book`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request, params }) => handleBookForm(request, params.id) } },
  component: BookScreen,
  errorComponent: BookError,
  notFoundComponent: BookNotFound,
})

function BookScreen() {
  const data = Route.useLoaderData()
  const search = Route.useSearch()
  const { i18n } = useLingui()
  if (data.format === 'audio')
    return (
      <PrivateAudiobookPage
        page={data.page}
        notices={noticesFor(search, true, i18n)}
        rating={data.rating}
        status={data.status}
        journal={data.journal}
        offer={data.offer}
        offline={data.offline}
        editChapters={search.edit === 'chapters'}
        listenFrom={search.listen === undefined ? null : { episode: search.listen, ms: (search.at ?? 0) * 1000 }}
      />
    )
  return (
    <PrivateBookPage
      page={data.page}
      notices={noticesFor(search, false, i18n)}
      rating={data.rating}
      status={data.status}
      journal={data.journal}
      koreader={data.koreader}
      offer={data.offer}
    />
  )
}

function BookError(props: ErrorComponentProps) {
  const { t } = useLingui()
  if (!isAudioOfflineMissing(props.error)) return <RouteError {...props} />
  return (
    <OfflineMissingPage
      title={t`You’re offline`}
      text={t`This page needs a connection, unless it’s an audiobook downloaded on this device.`}
      downloadsLabel={t`Downloads`}
      testId="audiobook-offline"
    />
  )
}

/** The server says this account has no such book, so a downloaded copy of it on this device goes too. */
function BookNotFound() {
  const { id } = Route.useParams()
  useEffect(() => {
    void forgetGoneAudioCopy(id)
  }, [id])
  return <NotFound />
}
