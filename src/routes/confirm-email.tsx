import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, Link } from '@tanstack/react-router'
import { confirmSignInHref, LINK_INVALID_MESSAGE, tokenOf } from '~/client/features/account/sign-in-text'
import { AccountPage, Button, Notice } from '~/client/features/account/ui'
import { getConfirmPage } from '~/server/account-functions'
import { handleConfirmEmail } from '~/server/email/actions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'

export const Route = createFileRoute('/confirm-email')({
  validateSearch: (search: Record<string, unknown>): { token?: string } => ({ token: tokenOf(search) }),
  loaderDeps: ({ search }) => ({ token: search.token }),
  loader: ({ deps }) => getConfirmPage({ data: { token: deps.token } }),
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`Confirm your email address`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
      { name: 'referrer', content: 'strict-origin' },
    ],
  }),
  server: { handlers: { POST: ({ request }) => handleConfirmEmail(request) } },
  component: ConfirmEmailPage,
})

const linkClass = 'font-medium text-accent underline-offset-2 hover:underline'

function ConfirmEmailPage() {
  const { t } = useLingui()
  const page = Route.useLoaderData()
  const { token } = Route.useSearch()
  const email = page.state === 'ready' ? page.email : ''
  return (
    <AccountPage eyebrow={t`Account`} title={t`Confirm your email address`} titleTestId="confirm-email-title">
      {page.state === 'off' && (
        <Notice kind="error" data-testid="confirm-email-off">
          <Trans>Email isn’t set up on this server, so there is nothing to confirm.</Trans>
        </Notice>
      )}
      {page.state === 'unavailable' && (
        <Notice kind="error" data-testid="confirm-email-unavailable">
          <Trans>Confirming isn’t working right now. Try again in a few minutes.</Trans>
        </Notice>
      )}
      {page.state === 'invalid' && (
        <>
          <Notice kind="error" data-testid="confirm-email-invalid">
            {t(LINK_INVALID_MESSAGE)}
          </Notice>
          <p className="mt-6 text-[15px]">
            <Link to="/account" hash="email" className={linkClass} data-testid="confirm-email-account-link">
              <Trans>Send a new one from your account</Trans>
            </Link>
          </p>
        </>
      )}
      {page.state === 'signed-out' && (
        <>
          <p className="mt-6 max-w-[60ch] text-[16px] leading-relaxed text-ink" data-testid="confirm-email-signed-out">
            <Trans>Sign in to confirm this address. The link only works for the account that asked for it.</Trans>
          </p>
          <a
            href={confirmSignInHref(token)}
            data-testid="confirm-email-sign-in"
            className="mt-6 inline-flex h-12 items-center justify-center rounded-xl bg-accent-fill px-5 text-[15px] font-semibold text-on-accent hover:brightness-105"
          >
            <Trans>Sign in</Trans>
          </a>
        </>
      )}
      {page.state === 'other-account' && (
        <Notice kind="error" data-testid="confirm-email-other-account">
          <Trans>This link is for a different account. Sign out, then open it again.</Trans>
        </Notice>
      )}
      {page.state === 'ready' && (
        <form method="post" action="/confirm-email" className="mt-6 space-y-6">
          <input type="hidden" name="token" value={token ?? ''} />
          <p className="max-w-[60ch] text-[16px] leading-relaxed text-ink">
            <Trans>
              Use <strong className="font-semibold break-all">{email}</strong> as your account’s email address?
            </Trans>
          </p>
          <Button data-testid="confirm-email-confirm">
            <Trans>Confirm address</Trans>
          </Button>
        </form>
      )}
    </AccountPage>
  )
}
