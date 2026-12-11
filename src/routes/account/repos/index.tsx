import { msg } from '@lingui/core/macro'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { ReposPage } from '~/client/features/github-repos/ReposPage'
import { offlineFallback } from '~/client/features/offline/network'
import { reposFromCopies } from '~/client/features/offline/repo-reader'
import { getRepos } from '~/server/account-functions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'

export const Route = createFileRoute('/account/repos/')({
  beforeLoad: ({ context }) => {
    /** Offline, from the root or the prerendered app shell, the loader lists this device's copies instead. */
    if (!context.viewer && !context.offline && !context.shell)
      throw redirect({ to: '/login', search: { next: '/account/repos' } })
  },
  loader: async () => {
    try {
      return { ...(await getRepos()), offline: false }
    } catch (error) {
      if (!offlineFallback(error)) throw error
      return reposFromCopies()
    }
  },
  gcTime: 0,
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`Repositories`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  component: ReposScreen,
})

function ReposScreen() {
  const { offline, ...state } = Route.useLoaderData()
  return <ReposPage state={state} offline={offline} />
}
