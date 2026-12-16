import { msg } from '@lingui/core/macro'
import { createFileRoute } from '@tanstack/react-router'
import { ConsentPage } from '~/client/features/connected-apps/ConsentPage'
import { type ConsentShown, handleConsent, showConsent } from '~/server/oauth/authorize'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'

/**
 * Where an app sends a reader to connect it to their library, and where the page's forms post. Both handlers read the
 * raw request and hand the page what it shows, as the router's own reading of the query would change an app's `state`.
 */
export const Route = createFileRoute('/oauth/authorize')({
  server: {
    handlers: {
      GET: async ({ request, next }) => {
        const answer = await showConsent(request)
        return answer instanceof Response ? answer : next({ context: { consent: answer } })
      },
      POST: async ({ request, next }) => {
        const answer = await handleConsent(request)
        return answer instanceof Response ? answer : next({ context: { consent: answer } })
      },
    },
  },
  loader: ({ serverContext }): ConsentShown => {
    /** Start's types leave out what a handler gives `next`, so it is named here. */
    const { consent } = (serverContext ?? {}) as { consent?: ConsentShown }
    return consent ?? { kind: 'error', problem: 'request' }
  },
  /** Nothing of it is kept once the reader leaves the page. */
  gcTime: 0,
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`Connect an app`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  component: ConsentScreen,
})

function ConsentScreen() {
  return <ConsentPage shown={Route.useLoaderData()} />
}
