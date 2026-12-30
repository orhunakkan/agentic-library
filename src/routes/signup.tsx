import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import {
  finishErrorMessage,
  finishFieldErrors,
  isFinishError,
  isRequestError,
  requestErrorMessage,
  SIGNUP_CLOSED_MESSAGE,
  SIGNUP_LINK_INVALID_MESSAGE,
  SIGNUP_SENT_MESSAGE,
  SIGNUP_UNAVAILABLE_MESSAGE,
  signupSearch,
} from '~/client/features/account/signup-messages'
import { AccountPage, Button, Notice, TextField } from '~/client/features/account/ui'
import { getSignInAvailable, getSignupPage } from '~/server/account-functions'
import { handleSignup } from '~/server/signup/actions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { privateHead } from '~/shared/lib/site'

export const Route = createFileRoute('/signup')({
  validateSearch: signupSearch,
  loaderDeps: ({ search }) => ({ token: search.token }),
  loader: async ({ deps }) => {
    const [page, available] = await Promise.all([getSignupPage({ data: { token: deps.token } }), getSignInAvailable()])
    return { page, open: available.signup === 'open' }
  },
  head: ({ match }) => privateHead(pageI18n(match.context)._(msg`Create an account`), { strictReferrer: true }),
  server: { handlers: { POST: ({ request }) => handleSignup(request) } },
  component: SignupScreen,
})

const linkClass = 'font-medium text-accent underline-offset-2 hover:underline'

function Body({ testId, children }: { testId: string; children: ReactNode }) {
  return (
    <p className="mt-6 max-w-[60ch] text-[16px] leading-relaxed text-ink" data-testid={testId}>
      {children}
    </p>
  )
}

function LinkLine({
  to,
  testId,
  children,
}: {
  to: '/login' | '/account' | '/signup'
  testId: string
  children: ReactNode
}) {
  return (
    <p className="mt-6 text-[15px]">
      <Link to={to} className={linkClass} data-testid={testId}>
        {children}
      </Link>
    </p>
  )
}

type SignupPageData = Awaited<ReturnType<typeof getSignupPage>>

function SignupStateBody({
  page,
  open,
  token,
}: {
  page: SignupPageData
  open: boolean
  token: string | undefined
}): ReactNode {
  const { t } = useLingui()
  switch (page.state) {
    case 'signed-in': {
      const { username } = page
      return (
        <>
          <Body testId="sign-up-signed-in">
            <Trans>
              You’re signed in as <strong className="font-semibold">{username}</strong>. Sign out first to create
              another account.
            </Trans>
          </Body>
          <LinkLine to="/account" testId="sign-up-account-link">
            <Trans>Your account</Trans>
          </LinkLine>
        </>
      )
    }
    case 'off':
      return (
        <>
          <Body testId="sign-up-off">{t(SIGNUP_CLOSED_MESSAGE)}</Body>
          <LinkLine to="/login" testId="sign-up-sign-in-link">
            <Trans>Sign in</Trans>
          </LinkLine>
        </>
      )
    case 'invite-only':
      return (
        <>
          <Body testId="sign-up-invite-only">
            <Trans>
              Accounts on Folio are by invitation. If the site’s owner sent you an invite link, open it to create your
              account.
            </Trans>
          </Body>
          <LinkLine to="/login" testId="sign-up-sign-in-link">
            <Trans>Sign in</Trans>
          </LinkLine>
        </>
      )
    case 'request':
      return <RequestForm />
    case 'closed':
      return (
        <Notice kind="error" data-testid="sign-up-closed">
          {t(SIGNUP_CLOSED_MESSAGE)}
        </Notice>
      )
    case 'unavailable':
      return (
        <Notice kind="error" data-testid="sign-up-unavailable">
          {t(SIGNUP_UNAVAILABLE_MESSAGE)}
        </Notice>
      )
    case 'invalid':
      return (
        <>
          <Notice kind="error" data-testid="sign-up-link-invalid">
            {t(SIGNUP_LINK_INVALID_MESSAGE)}
          </Notice>
          {open ? (
            <LinkLine to="/signup" testId="sign-up-new-link">
              <Trans>Ask for a new one</Trans>
            </LinkLine>
          ) : (
            <Body testId="sign-up-ask-owner">
              <Trans>Ask the site’s owner for a new invite.</Trans>
            </Body>
          )}
        </>
      )
    case 'ready':
      return <FinishForm token={token ?? ''} kind={page.kind} email={page.email} />
  }
}

function SignupScreen() {
  const { t } = useLingui()
  const { page, open } = Route.useLoaderData()
  const { token } = Route.useSearch()
  return (
    <AccountPage
      eyebrow={t`Account`}
      title={t`Create an account`}
      titleTestId="sign-up-title"
      lead={
        page.state === 'request'
          ? t`An account keeps your own books, highlights and bookmarks, and lets you ask the book on your own API key.`
          : undefined
      }
    >
      <SignupStateBody page={page} open={open} token={token} />
    </AccountPage>
  )
}

function RequestForm() {
  const { t } = useLingui()
  const { status, error } = Route.useSearch()
  if (status === 'sent')
    return (
      <>
        <Notice kind="success" data-testid="sign-up-sent">
          {t(SIGNUP_SENT_MESSAGE)}
        </Notice>
        <LinkLine to="/signup" testId="sign-up-different-address">
          <Trans>Use a different address</Trans>
        </LinkLine>
      </>
    )
  const shown = isRequestError(error) ? error : undefined
  return (
    <>
      {shown && (
        <Notice kind="error" id="signup-error" data-testid="sign-up-error">
          {t(requestErrorMessage(shown))}
        </Notice>
      )}
      <form method="post" action="/signup" className="mt-8 max-w-[420px] space-y-5">
        <TextField
          label={t`Email address`}
          name="email"
          type="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          hint={t`Folio mails you a link to finish signing up. It uses the address only for that, for resetting a forgotten password and for notices about your account.`}
          required
          maxLength={254}
          aria-invalid={shown === 'invalid' || undefined}
          aria-describedby={shown ? 'signup-error' : undefined}
        />
        <div hidden>
          <label>
            Website
            <input type="text" name="website" data-testid="sign-up-website" tabIndex={-1} autoComplete="off" />
          </label>
        </div>
        <Button data-testid="sign-up-send-link">
          <Trans>Send sign-up link</Trans>
        </Button>
      </form>
      <p className="mt-8 max-w-[60ch] text-[14px] leading-relaxed text-muted">
        <Trans>
          What Folio keeps: your username, a hash of your password, your email address and what you add to your account.
          Nothing is sold or shared. You can download or delete all of it from your account page.{' '}
          <Link to="/privacy" className={linkClass} data-testid="sign-up-privacy">
            Privacy
          </Link>{' '}
          has the details. Making an account means you agree to the{' '}
          <Link to="/terms" className={linkClass} data-testid="sign-up-terms">
            Terms
          </Link>
          .
        </Trans>
      </p>
      <p className="mt-4 text-[14px] text-muted">
        <Trans>
          Already have an account?{' '}
          <Link to="/login" className={linkClass} data-testid="sign-up-sign-in-link">
            Sign in
          </Link>
        </Trans>
      </p>
    </>
  )
}

function FinishForm({ token, kind, email }: { token: string; kind: 'email' | 'invite'; email: string | null }) {
  const { t } = useLingui()
  const { error, reason, username } = Route.useSearch()
  const shown = isFinishError(error) ? error : undefined
  const fields = finishFieldErrors(shown)
  const describedBy = shown ? 'signup-error' : undefined
  return (
    <>
      <p className="mt-3 max-w-[60ch] text-[16px] leading-relaxed text-muted">
        {kind === 'email' ? (
          <Trans>
            For <strong className="font-semibold text-ink">{email}</strong>.
          </Trans>
        ) : (
          t`You’ve been invited to Folio.`
        )}
      </p>
      {shown && (
        <Notice kind="error" id="signup-error" data-testid="sign-up-error">
          {t(finishErrorMessage(shown, reason))}
        </Notice>
      )}
      <form method="post" action="/signup" className="mt-8 max-w-[420px] space-y-5">
        <input type="hidden" name="token" value={token} />
        <TextField
          label={t`Username`}
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          hint={t`3 to 32 characters: lowercase letters, digits, - and _. It can’t be changed later.`}
          required
          maxLength={32}
          defaultValue={username ?? ''}
          aria-invalid={fields.username || undefined}
          aria-describedby={fields.username ? describedBy : undefined}
        />
        <TextField
          label={t`Password`}
          name="password"
          type="password"
          data-testid="sign-up-password"
          autoComplete="new-password"
          hint={t`15 to 256 characters.`}
          required
          minLength={15}
          maxLength={256}
          aria-invalid={fields.password || undefined}
          aria-describedby={fields.password ? describedBy : undefined}
        />
        <TextField
          label={t`Confirm password`}
          name="confirm"
          data-testid="sign-up-confirm-password"
          type="password"
          autoComplete="new-password"
          required
          aria-invalid={fields.confirm || undefined}
          aria-describedby={fields.confirm ? describedBy : undefined}
        />
        <Button data-testid="sign-up-create-account">
          <Trans>Create account</Trans>
        </Button>
      </form>
    </>
  )
}
