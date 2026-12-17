import { msg } from '@lingui/core/macro'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { OrganisePage } from '~/client/features/organise/OrganisePage'
import { getOrganisePage } from '~/server/account-functions'
import { handleOrganise } from '~/server/organise/actions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'
import { ORGANISE_DONE, ORGANISE_ERRORS, type OrganiseDone, type OrganiseError } from '~/shared/organise/contract'
import { isUuid } from '~/shared/uuid'

interface OrganiseSearch {
  /** The one book to suggest shelves for, from that book's own page. */
  book?: string
  status?: OrganiseDone
  /** How many items `status` is about. */
  count?: number
  error?: OrganiseError
}

/** The Organise page, and where its forms post. */
export const Route = createFileRoute('/account/organise')({
  validateSearch: (search: Record<string, unknown>): OrganiseSearch => ({
    book: typeof search.book === 'string' && isUuid(search.book) ? search.book : undefined,
    status: ORGANISE_DONE.find((status) => status === search.status),
    count: Number.isSafeInteger(search.count) && Number(search.count) >= 0 ? Number(search.count) : undefined,
    error: ORGANISE_ERRORS.find((error) => error === search.error),
  }),
  beforeLoad: ({ context, search }) => {
    const next = search.book ? `/account/organise?book=${search.book}` : '/account/organise'
    if (!context.viewer) throw redirect({ to: '/login', search: { next } })
  },
  server: { handlers: { POST: ({ request }) => handleOrganise(request) } },
  loaderDeps: ({ search }) => ({ book: search.book }),
  loader: ({ deps }) => getOrganisePage({ data: deps }),
  /** Nothing of it is kept once the reader leaves the page. */
  gcTime: 0,
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`Organise`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  component: OrganiseScreen,
})

function OrganiseScreen() {
  const page = Route.useLoaderData()
  const { status, count, error } = Route.useSearch()
  return <OrganisePage page={page} notice={error ?? status} count={count ?? 0} />
}
