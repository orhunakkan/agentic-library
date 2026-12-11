import { msg } from '@lingui/core/macro'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { FeedPage } from '~/client/features/feeds/FeedPage'
import { FEED_DONE_TEXT, FEED_NOTICE_TEXT, type FeedDone, type FeedError } from '~/client/features/feeds/feed-messages'
import { getFeed } from '~/server/account-functions'
import { handleFeedForm } from '~/server/feeds/actions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'

interface FeedSearch {
  status?: FeedDone
  error?: FeedError
}

const STATUSES = Object.keys(FEED_DONE_TEXT) as FeedDone[]
const ERRORS = Object.keys(FEED_NOTICE_TEXT) as FeedError[]

export const Route = createFileRoute('/account/feed/')({
  validateSearch: (search: Record<string, unknown>): FeedSearch => ({
    status: STATUSES.find((s) => s === search.status),
    error: ERRORS.find((e) => e === search.error),
  }),
  beforeLoad: ({ context, location }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: location.href } })
  },
  loader: () => getFeed(),
  gcTime: 0,
  head: ({ match }) => ({
    meta: [{ title: `${pageI18n(match.context)._(msg`Feed`)} | ${SITE_NAME}` }, { name: 'robots', content: 'noindex' }],
  }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request }) => handleFeedForm(request) } },
  component: FeedScreen,
})

function FeedScreen() {
  const { status, error } = Route.useSearch()
  return <FeedPage state={Route.useLoaderData()} notice={status ?? error} />
}
