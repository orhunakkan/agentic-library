import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { createFileRoute, type ErrorComponentProps } from '@tanstack/react-router'
import { useEffect } from 'react'
import { RouteError } from '~/client/components/ErrorPage'
import { NotFound } from '~/client/components/NotFound'
import { refreshCopy } from '~/client/features/offline/download'
import { offlineFallback } from '~/client/features/offline/network'
import { OfflineMissingPage } from '~/client/features/offline/OfflineMissingPage'
import { isOfflineMissing, readerPageFromCopy } from '~/client/features/offline/offline-reader'
import { forgetGoneCopy } from '~/client/features/offline/reconcile'
import { readCopy } from '~/client/features/offline/store'
import { Reader } from '~/client/features/reader/Reader'
import { getReaderPage } from '~/server/functions'
import { isPrivateBookSlug } from '~/shared/content/book-slug'
import { pageI18n } from '~/shared/i18n/catalogs'
import { canonicalLinks } from '~/shared/lib/site'

const compared = new Set<string>()

async function refreshIfOld(slug: string, version: string) {
  if (compared.has(slug) || !version) return
  compared.add(slug)
  const copy = await readCopy(slug).catch(() => null)
  if (copy && copy.version !== version) await refreshCopy(slug)
}

export const Route = createFileRoute('/read/$book/$part/{-$n}')({
  loader: async ({ params }) => {
    try {
      return {
        ...(await getReaderPage({ data: { book: params.book, part: params.part, n: params.n } })),
        offline: false,
        offlineAccount: null,
      }
    } catch (error) {
      if (!offlineFallback(error)) throw error
      return readerPageFromCopy(params.book, params.part, params.n)
    }
  },
  head: ({ loaderData, match }) => {
    if (!loaderData) return {}
    const { view } = loaderData
    if (isPrivateBookSlug(view.book.slug))
      return { meta: [{ title: view.documentTitle }, { name: 'robots', content: 'noindex' }] }
    const { title, author } = view.book
    const { chapterTitle } = view
    return {
      meta: [
        { title: view.documentTitle },
        { name: 'description', content: pageI18n(match.context)._(msg`${title} by ${author}: ${chapterTitle}`) },
        { property: 'og:title', content: `${view.book.title} · ${view.chapterTitle}` },
        { property: 'og:type', content: 'book' },
        { property: 'og:image', content: `/og/book/${view.book.slug}.png` },
      ],
      links: canonicalLinks(match.context.appOrigin, view.canonicalPath),
    }
  },
  component: ReaderRoute,
  errorComponent: ReaderError,
  notFoundComponent: ReaderNotFound,
})

function ReaderRoute() {
  const { view, offline, offlineVersion, offlineAccount, audio } = Route.useLoaderData()
  const { viewer } = Route.useRouteContext()
  useEffect(() => {
    if (!offline) void refreshIfOld(view.book.slug, offlineVersion)
  }, [view.book.slug, offline, offlineVersion])
  return (
    <Reader
      view={view}
      signedIn={viewer !== null && !offline}
      offline={offline}
      offlineAccount={offline ? offlineAccount : null}
      audio={offline ? null : audio}
    />
  )
}

function ReaderNotFound() {
  const { book } = Route.useParams()
  useEffect(() => {
    void forgetGoneCopy(book)
  }, [book])
  return <NotFound />
}

function ReaderError(props: ErrorComponentProps) {
  const { t } = useLingui()
  if (!isOfflineMissing(props.error)) return <RouteError {...props} />
  return (
    <OfflineMissingPage
      title={t`You’re offline`}
      text={t`This book isn’t downloaded on this device.`}
      downloadsLabel={t`Downloaded books`}
      testId="reader-offline"
    />
  )
}
