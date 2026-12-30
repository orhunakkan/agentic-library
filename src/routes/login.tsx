import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { LogIn } from 'lucide-react'
import { useEffect } from 'react'
import { LOGIN_ERROR_MESSAGES, loginSearch, signInFooter } from '~/client/features/account/sign-in-text'
import { clearBrowserAccountData } from '~/client/features/account/sign-out'
import { AccountPage, Button, Notice, TextField } from '~/client/features/account/ui'
import { forgetAccountFiles } from '~/client/features/offline/store'
import { PasskeySignIn } from '~/client/features/passkeys/PasskeySignIn'
import { browserStorage } from '~/client/lib/storage-keys'
import { handleLogin } from '~/server/account-actions'
import { getSignInAvailable } from '~/server/account-functions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { safeNext } from '~/shared/lib/safe-next'
import { privateHead } from '~/shared/lib/site'

export const Route = createFileRoute('/login')({
  validateSearch: loginSearch,
  beforeLoad: ({ context, search }) => {
    if (context.viewer) throw redirect({ href: safeNext(search.next) })
  },
  loader: () => getSignInAvailable(),
  head: ({ match }) => privateHead(pageI18n(match.context)._(msg`Sign in`)),
  server: { handlers: { POST: ({ request }) => handleLogin(request) } },
  component: LoginPage,
})

type LoginSearch = ReturnType<typeof loginSearch>

function LoginNotices({
  available,
  status,
  error,
  errorId,
}: {
  available: boolean
  status: LoginSearch['status']
  error: LoginSearch['error']
  errorId: string | undefined
}) {
  const { t } = useLingui()
  return (
    <>
      {!available && (
        <Notice kind="error" data-testid="sign-in-unavailable">
          <Trans>The database isn’t configured on this server, so signing in isn’t available.</Trans>
        </Notice>
      )}
      {status === 'account-deleted' && (
        <Notice kind="success" data-testid="sign-in-account-deleted">
          <Trans>Your account and everything in it have been deleted.</Trans>
        </Notice>
      )}
      {status === 'password-reset' && (
        <Notice kind="success" data-testid="sign-in-password-reset">
          <Trans>Your password has been changed and every session signed out. Sign in with the new one.</Trans>
        </Notice>
      )}
      {error && (
        <Notice kind="error" id={errorId} data-testid="sign-in-error">
          {t(LOGIN_ERROR_MESSAGES[error])}
        </Notice>
      )}
    </>
  )
}

function PasswordSignInForm({
  next,
  mail,
  error,
  errorId,
}: {
  next: string | undefined
  mail: boolean
  error: LoginSearch['error']
  errorId: string | undefined
}) {
  const { t } = useLingui()
  return (
    <form method="post" action="/login" className="mt-8 max-w-[420px] space-y-5">
      <input type="hidden" name="next" value={next ?? ''} />
      <TextField
        label={t`Username`}
        name="username"
        autoComplete="username"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        required
        maxLength={64}
        aria-invalid={error === 'invalid' || undefined}
        aria-describedby={errorId}
      />
      <TextField
        label={t`Password`}
        name="password"
        type="password"
        data-testid="password"
        autoComplete="current-password"
        required
        maxLength={1024}
        aria-invalid={error === 'invalid' || undefined}
        aria-describedby={errorId}
      />
      {mail && (
        <p className="-mt-2 text-[14px]">
          <Link
            to="/forgot-password"
            data-testid="sign-in-forgot-password"
            className="font-medium text-accent underline-offset-2 hover:underline"
          >
            <Trans>Forgot your password?</Trans>
          </Link>
        </p>
      )}
      <Button data-testid="sign-in">
        <Trans>Sign in</Trans>
      </Button>
    </form>
  )
}

function SsoSignInForm({ next, ssoName }: { next: string | undefined; ssoName: string }) {
  return (
    <div className="mt-6 max-w-[420px]">
      <div className="flex items-center gap-3 text-[13px] text-muted">
        <span className="h-px flex-1 bg-line" />
        <Trans>or</Trans>
        <span className="h-px flex-1 bg-line" />
      </div>
      <form method="post" action="/oidc/start" className="mt-6">
        <input type="hidden" name="intent" value="sign-in" />
        <input type="hidden" name="next" value={next ?? ''} />
        <Button variant="secondary" data-testid="sign-in-sso" className="w-full sm:w-auto">
          <LogIn className="size-4" aria-hidden />
          <Trans>Sign in with {ssoName}</Trans>
        </Button>
      </form>
    </div>
  )
}

function LoginPage() {
  const { t } = useLingui()
  const { signIn: available, mail, signup, sso } = Route.useLoaderData()
  const footer = signInFooter(signup, mail)
  const { next, error, status } = Route.useSearch()
  const errorId = error ? 'login-error' : undefined
  const deleted = status === 'account-deleted'
  useEffect(() => {
    if (!deleted) return
    clearBrowserAccountData(browserStorage())
    void forgetAccountFiles().catch(() => {})
  }, [deleted])
  return (
    <AccountPage
      eyebrow={t`Account`}
      title={t`Sign in`}
      titleTestId="sign-in-title"
      lead={t`Sign in to read and listen to your own books, with your highlights, notes and settings.`}
    >
      <LoginNotices available={available} status={status} error={error} errorId={errorId} />
      <PasswordSignInForm next={next} mail={mail} error={error} errorId={errorId} />
      {available && sso && <SsoSignInForm next={next} ssoName={sso.name} />}
      {available && <PasskeySignIn next={next} showDivider={!sso} />}
      <p className="mt-8 text-[14px] text-muted">
        {t(footer.text)}
        {footer.link && (
          <>
            {' '}
            <Link
              to={footer.link.href}
              data-testid="sign-in-sign-up-link"
              className="font-semibold text-accent underline-offset-2 hover:underline"
            >
              {t(footer.link.label)}
            </Link>
          </>
        )}
      </p>
    </AccountPage>
  )
}
