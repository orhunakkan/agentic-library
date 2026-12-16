import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { TwoStepStep } from '~/client/features/account/TwoStepSection'
import { AccountPage } from '~/client/features/account/ui'
import { handleTwoStep, type TwoStepShown } from '~/server/totp/actions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'

/**
 * Where the two-step forms post. The page shows only what its own POST answered with, the app's secret or the recovery
 * codes, in that one response: opened any other way, it goes back to the account page.
 */
export const Route = createFileRoute('/account/two-step')({
  beforeLoad: ({ context }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: '/account' } })
  },
  server: {
    handlers: {
      POST: async ({ request, next }) => {
        const answer = await handleTwoStep(request)
        return answer instanceof Response ? answer : next({ context: { twoStep: answer } })
      },
    },
  },
  loader: ({ serverContext }) => {
    /** Start's types leave out what a handler gives `next`, so it is named here. */
    const { twoStep } = (serverContext ?? {}) as { twoStep?: TwoStepShown }
    if (!twoStep) throw redirect({ to: '/account', hash: 'two-step' })
    return twoStep
  },
  /** Nothing of it is kept once the reader leaves the page. */
  gcTime: 0,
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`Two-step sign-in`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  component: TwoStepPage,
})

function TwoStepPage() {
  const { t } = useLingui()
  return (
    <AccountPage eyebrow={t`Account`} title={t`Two-step sign-in`} titleTestId="two-step-title" nav>
      <TwoStepStep shown={Route.useLoaderData()} />
    </AccountPage>
  )
}
