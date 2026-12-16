import { msg } from '@lingui/core/macro'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { WebhooksPage } from '~/client/features/webhooks/WebhooksPage'
import { WEBHOOK_NOTICES, type WebhookNotice } from '~/client/features/webhooks/webhook-text'
import { getWebhooksPage } from '~/server/account-functions'
import { handleWebhooks, type WebhookShown } from '~/server/webhooks/actions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'

/**
 * The Webhooks page, and where its forms post. A new secret, and a refused webhook as it was typed, are shown only in
 * the answer to the form that made them.
 */
export const Route = createFileRoute('/account/webhooks')({
  validateSearch: (search: Record<string, unknown>): { status?: WebhookNotice; error?: WebhookNotice } => {
    const known = (value: unknown) => WEBHOOK_NOTICES.find((notice) => notice === value)
    return { status: known(search.status), error: known(search.error) }
  },
  beforeLoad: ({ context }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: '/account/webhooks' } })
  },
  server: {
    handlers: {
      POST: async ({ request, next }) => {
        const answer = await handleWebhooks(request)
        return answer instanceof Response ? answer : next({ context: { webhook: answer } })
      },
    },
  },
  loader: async ({ serverContext }) => {
    /** Start's types leave out what a handler gives `next`, so it is named here. */
    const { webhook } = (serverContext ?? {}) as { webhook?: WebhookShown }
    return { page: await getWebhooksPage(), shown: webhook }
  },
  /** Nothing of it is kept once the reader leaves the page. */
  gcTime: 0,
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`Webhooks`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  component: WebhooksScreen,
})

function WebhooksScreen() {
  const { page, shown } = Route.useLoaderData()
  const { status, error } = Route.useSearch()
  return <WebhooksPage page={page} shown={shown} notice={error ?? status} />
}
