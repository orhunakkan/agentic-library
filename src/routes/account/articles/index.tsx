import { msg } from '@lingui/core/macro'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { ArticlesPage } from '~/client/features/articles/ArticlesPage'
import {
  type ArticlesDone,
  type ArticlesError,
  DONE_TEXT,
  ERROR_TEXT,
} from '~/client/features/articles/article-messages'
import { getArticles } from '~/server/account-functions'
import { handleArticlesForm } from '~/server/articles/actions'
import { MAX_ARTICLE_URL_LENGTH } from '~/shared/articles/contract'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'
import { isUuid } from '~/shared/uuid'

interface ArticlesSearch {
  url?: string
  /** The share the page was opened from, which saves `url` without a click if the service worker marked it. */
  shared?: string
  /** The Archive tab; the inbox is the default. */
  view?: 'archive'
  status?: ArticlesDone
  error?: ArticlesError
}

const ERRORS = Object.keys(ERROR_TEXT) as ArticlesError[]
const STATUSES = Object.keys(DONE_TEXT) as ArticlesDone[]

export const Route = createFileRoute('/account/articles/')({
  validateSearch: (search: Record<string, unknown>): ArticlesSearch => ({
    url: typeof search.url === 'string' && search.url.length <= MAX_ARTICLE_URL_LENGTH ? search.url : undefined,
    shared: typeof search.shared === 'string' && isUuid(search.shared) ? search.shared : undefined,
    view: search.view === 'archive' ? 'archive' : undefined,
    status: STATUSES.find((s) => s === search.status),
    error: ERRORS.find((e) => e === search.error),
  }),
  beforeLoad: ({ context, location }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: location.href } })
  },
  loader: () => getArticles(),
  gcTime: 0,
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`Articles`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request }) => handleArticlesForm(request) } },
  component: ArticlesScreen,
})

function ArticlesScreen() {
  const { url, shared, view, status, error } = Route.useSearch()
  return (
    <ArticlesPage
      state={Route.useLoaderData()}
      view={view ?? 'inbox'}
      initialUrl={url}
      shareId={shared}
      notice={status ?? error}
    />
  )
}
