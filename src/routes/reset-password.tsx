import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, Link } from '@tanstack/react-router'
import { newPasswordMessage } from '~/client/features/account/password-text'
import {
  LINK_INVALID_MESSAGE,
  RESET_OFF_MESSAGE,
  RESET_UNAVAILABLE_MESSAGE,
  resetFieldError,
  resetSearch,
} from '~/client/features/account/sign-in-text'
import { AccountPage, Button, Notice, TextField } from '~/client/features/account/ui'
import { getResetPage } from '~/server/account-functions'
import { handleResetPassword } from '~/server/email/actions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'

export const Route = createFileRoute('/reset-password')({
  validateSearch: resetSearch,
  loaderDeps: ({ search }) => ({ token: search.token }),
  loader: ({ deps }) => getResetPage({ data: { token: deps.token } }),
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`Choose a new password`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
      { name: 'referrer', content: 'strict-origin' },
    ],
  }),
  server: { handlers: { POST: ({ request }) => handleResetPassword(request) } },
  component: ResetPasswordPage,
})

function ResetPasswordForm({
  username,
  twoStep,
  token,
  fieldError,
  reason,
}: {
  username: string
  twoStep: boolean
  token: string
  fieldError: ReturnType<typeof resetFieldError>
  reason: ReturnType<typeof Route.useSearch>['reason']
}) {
  const { t } = useLingui()
  return (
    <>
      <p className="mt-3 max-w-[60ch] text-[16px] leading-relaxed text-muted">
        <Trans>
          For the account <strong className="font-semibold text-ink">{username}</strong>. Changing it signs you out
          everywhere.
        </Trans>
      </p>
      {twoStep && (
        <p className="mt-3 max-w-[60ch] text-[16px] leading-relaxed text-muted" data-testid="reset-password-two-step">
          <Trans>
            Two-step sign-in stays on: you’ll still need a code from your authenticator app, or a recovery code, to sign
            in.
          </Trans>
        </p>
      )}
      {fieldError && (
        <Notice kind="error" id="reset-error" data-testid="reset-password-error">
          {t(newPasswordMessage(fieldError, reason))}
        </Notice>
      )}
      <form method="post" action="/reset-password" className="mt-8 max-w-[420px] space-y-5">
        <input type="hidden" name="token" value={token} />
        <input type="hidden" name="username" autoComplete="username" value={username} />
        <TextField
          label={t`New password`}
          name="password"
          type="password"
          data-testid="reset-password-new"
          autoComplete="new-password"
          hint={t`15 to 256 characters.`}
          required
          minLength={15}
          maxLength={256}
          aria-invalid={fieldError !== undefined || undefined}
          aria-describedby={fieldError ? 'reset-error' : undefined}
        />
        <TextField
          label={t`Confirm new password`}
          name="confirm"
          data-testid="reset-password-confirm"
          type="password"
          autoComplete="new-password"
          required
          aria-invalid={fieldError === 'mismatch' || undefined}
          aria-describedby={fieldError ? 'reset-error' : undefined}
        />
        <Button data-testid="reset-password-change">
          <Trans>Change password</Trans>
        </Button>
      </form>
    </>
  )
}

function ResetPasswordPage() {
  const { t } = useLingui()
  const page = Route.useLoaderData()
  const { token, error, reason } = Route.useSearch()
  const fieldError = resetFieldError(error)
  return (
    <AccountPage eyebrow={t`Account`} title={t`Choose a new password`} titleTestId="reset-password-title">
      {page.state === 'off' && (
        <Notice kind="error" data-testid="reset-password-off">
          {t(RESET_OFF_MESSAGE)}
        </Notice>
      )}
      {(page.state === 'unavailable' || error === 'unavailable') && (
        <Notice kind="error" data-testid="reset-password-unavailable">
          {t(RESET_UNAVAILABLE_MESSAGE)}
        </Notice>
      )}
      {page.state === 'invalid' && (
        <>
          <Notice kind="error" data-testid="reset-password-invalid">
            {t(LINK_INVALID_MESSAGE)}
          </Notice>
          <p className="mt-6 text-[15px]">
            <Link
              to="/forgot-password"
              data-testid="reset-password-new-link"
              className="font-medium text-accent underline-offset-2 hover:underline"
            >
              <Trans>Ask for a new one</Trans>
            </Link>
          </p>
        </>
      )}
      {page.state === 'ready' && (
        <ResetPasswordForm
          username={page.username}
          twoStep={page.twoStep}
          token={token ?? ''}
          fieldError={fieldError}
          reason={reason}
        />
      )}
    </AccountPage>
  )
}
