import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, Link } from '@tanstack/react-router'
import { FORGOT_ERROR_MESSAGES, forgotSearch, RESET_OFF_MESSAGE } from '~/client/features/account/sign-in-text'
import { AccountPage, Button, Notice, TextField } from '~/client/features/account/ui'
import { getSignInAvailable } from '~/server/account-functions'
import { handleForgotPassword } from '~/server/email/actions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'

export const Route = createFileRoute('/forgot-password')({
  validateSearch: forgotSearch,
  loader: () => getSignInAvailable(),
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`Reset your password`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  server: { handlers: { POST: ({ request }) => handleForgotPassword(request) } },
  component: ForgotPasswordPage,
})

function ForgotPasswordPage() {
  const { t } = useLingui()
  const { mail } = Route.useLoaderData()
  const { status, error } = Route.useSearch()
  const errorId = error ? 'forgot-error' : undefined
  if (!mail)
    return (
      <AccountPage eyebrow={t`Account`} title={t`Reset your password`} titleTestId="forgot-password-title">
        <Notice kind="error" data-testid="forgot-password-off">
          {t(RESET_OFF_MESSAGE)}
        </Notice>
        <BackToSignIn />
      </AccountPage>
    )
  return (
    <AccountPage
      eyebrow={t`Account`}
      title={t`Reset your password`}
      titleTestId="forgot-password-title"
      lead={t`Enter your username or your account’s email address. If the account has a confirmed address, we’ll send it a link to choose a new password.`}
    >
      {status === 'sent' && (
        <Notice kind="success" data-testid="forgot-password-sent">
          <Trans>
            If that account has a confirmed email address, a link is on its way. It works once, for 30 minutes. Check
            your spam folder if it doesn’t arrive.
          </Trans>
        </Notice>
      )}
      {error && (
        <Notice kind="error" id={errorId} data-testid="forgot-password-error">
          {t(FORGOT_ERROR_MESSAGES[error])}
        </Notice>
      )}
      <form method="post" action="/forgot-password" className="mt-8 max-w-[420px] space-y-5">
        <TextField
          label={t`Username or email address`}
          name="identifier"
          data-testid="forgot-password-identifier"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          maxLength={254}
          aria-invalid={error === 'invalid' || undefined}
          aria-describedby={errorId}
        />
        <Button data-testid="forgot-password-send">
          <Trans>Send reset link</Trans>
        </Button>
      </form>
      <BackToSignIn />
    </AccountPage>
  )
}

function BackToSignIn() {
  return (
    <p className="mt-8 text-[15px]">
      <Link
        to="/login"
        data-testid="forgot-password-back"
        className="font-medium text-accent underline-offset-2 hover:underline"
      >
        <Trans>Back to sign in</Trans>
      </Link>
    </p>
  )
}
