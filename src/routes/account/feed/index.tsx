import { createFileRoute, redirect } from '@tanstack/react-router'
import { type FeedNotice, FeedPage } from '~/client/features/feeds/FeedPage'
import { FEED_DONE_TEXT, FEED_NOTICE_TEXT } from '~/client/features/feeds/feed-messages'
import { getFeed } from '~/server/account-functions'
import { handleFeedForm } from '~/server/feeds/actions'
import { SITE_NAME } from '~/shared/lib/site'

interface FeedSearch {
  status?: keyof typeof FEED_DONE_TEXT
  error?: keyof typeof FEED_NOTICE_TEXT
}

const STATUSES = Object.keys(FEED_DONE_TEXT) as (keyof typeof FEED_DONE_TEXT)[]
const ERRORS = Object.keys(FEED_NOTICE_TEXT) as (keyof typeof FEED_NOTICE_TEXT)[]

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
  head: () => ({ meta: [{ title: `Feed | ${SITE_NAME}` }, { name: 'robots', content: 'noindex' }] }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request }) => handleFeedForm(request) } },
  component: FeedScreen,
})

function FeedScreen() {
  const { status, error } = Route.useSearch()
  const notice: FeedNotice | undefined = status ?? error
  return <FeedPage state={Route.useLoaderData()} notice={notice} />
}
