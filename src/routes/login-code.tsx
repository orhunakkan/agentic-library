import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { CODE_WRONG_MESSAGE } from '~/client/features/account/account-messages'
import { loginCodeSearch } from '~/client/features/account/sign-in-text'
import { useSubmitOnce } from '~/client/features/account/submit-once'
import { AccountPage, Button, Notice, TextField } from '~/client/features/account/ui'
import { handleSignInCode } from '~/server/totp/sign-in'
import { pageI18n } from '~/shared/i18n/catalogs'
import { DEFAULT_AFTER_SIGN_IN } from '~/shared/lib/safe-next'
import { SITE_NAME } from '~/shared/lib/site'

/** The second step of signing in with a password, for an account with two-step sign-in on. */
export const Route = createFileRoute('/login-code')({
  validateSearch: loginCodeSearch,
  beforeLoad: ({ context }) => {
    if (context.viewer) throw redirect({ href: DEFAULT_AFTER_SIGN_IN })
  },
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`Enter your code`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  server: { handlers: { POST: ({ request }) => handleSignInCode(request) } },
  component: LoginCodePage,
})

function LoginCodePage() {
  const { t } = useLingui()
  const submitOnce = useSubmitOnce()
  const wrong = Route.useSearch().error === 'wrong'
  return (
    <AccountPage
      eyebrow={t`Account`}
      title={t`Enter your code`}
      titleTestId="login-code-title"
      lead={t`Type the six-digit code your authenticator app shows for Folio.`}
    >
      {wrong && (
        <Notice kind="error" id="login-code-error" data-testid="login-code-error">
          {t(CODE_WRONG_MESSAGE)}
        </Notice>
      )}
      <form method="post" action="/login-code" onSubmit={submitOnce} className="mt-8 max-w-[420px] space-y-5">
        <TextField
          label={t`Code`}
          name="code"
          autoComplete="one-time-code"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          maxLength={64}
          autoFocus
          aria-invalid={wrong || undefined}
          aria-describedby={wrong ? 'login-code-error' : undefined}
        />
        <Button data-testid="login-code-sign-in">
          <Trans>Sign in</Trans>
        </Button>
      </form>
      <p className="mt-8 max-w-[60ch] text-[14px] text-muted">
        <Trans>
          No phone? Use a recovery code instead: type it in the same field. Without either, ask the site’s owner to
          reset your password, which also turns two-step sign-in off.
        </Trans>
      </p>
      <p className="mt-3 text-[14px]">
        <Link
          to="/login"
          data-testid="login-code-back"
          className="font-medium text-accent underline-offset-2 hover:underline"
        >
          <Trans>Back to sign in</Trans>
        </Link>
      </p>
    </AccountPage>
  )
}
