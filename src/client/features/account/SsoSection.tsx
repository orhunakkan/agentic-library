import { Link2 } from 'lucide-react'
import { ACCOUNT_STATUS_TEXT, type AccountError, type AccountStatus, isSsoError, SSO_ERRORS } from './account-messages'
import { Button, DateTime, mutedText, Notice, Section, TextField } from './ui'

/** The account page's single sign-on, as `getAccountPage` sends it. */
export interface SsoState {
  name: string
  identity: { email: string | null; createdAt: string; lastUsedAt: string | null } | null
}

/**
 * Link or unlink the account's identity at the single sign-on provider. Shown only while single sign-on is on.
 * Linking asks for the current password. An account with no password stays linked, since single sign-on is how it
 * confirms changes, and can't link without a password to confirm with.
 */
export function SsoSection({
  sso,
  hasPassword,
  status,
  error,
}: {
  sso: SsoState
  hasPassword: boolean
  status: AccountStatus | undefined
  error: AccountError | undefined
}) {
  const shown = isSsoError(error) ? error : undefined
  const said = status === 'sso-linked' || status === 'sso-unlinked' ? ACCOUNT_STATUS_TEXT[status] : null
  const { name, identity } = sso
  return (
    <Section id="sso" title="Single sign-on">
      {said && (
        <Notice kind="success" data-testid="account-sso-status">
          {said}
        </Notice>
      )}
      {shown && (
        <Notice kind="error" id="sso-error" data-testid="account-sso-error">
          {SSO_ERRORS[shown]}
        </Notice>
      )}
      {identity ? (
        <>
          <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-8 gap-y-3 text-[15px] first:mt-0">
            <dt className="text-muted">Provider</dt>
            <dd className="font-medium text-ink">{name}</dd>
            <dt className="text-muted">Email</dt>
            <dd className="font-medium break-all text-ink" data-testid="account-sso-email">
              {identity.email ?? 'Not shared'}
            </dd>
            <dt className="text-muted">Linked</dt>
            <dd className="font-medium text-ink">
              <DateTime iso={identity.createdAt} />
            </dd>
            <dt className="text-muted">Last used</dt>
            <dd className="font-medium text-ink">
              {identity.lastUsedAt ? <DateTime iso={identity.lastUsedAt} /> : 'Never'}
            </dd>
          </dl>
          {hasPassword ? (
            <form method="post" action="/account" className="mt-6">
              <input type="hidden" name="intent" value="sso-unlink" />
              <Button variant="secondary" data-testid="account-sso-unlink">
                Unlink
              </Button>
            </form>
          ) : (
            <p className={`${mutedText} mt-6`}>
              Your account has no password, so it confirms changes with {name}. Set a password to unlink it.
            </p>
          )}
        </>
      ) : hasPassword ? (
        <>
          <p className={`${mutedText} mt-6 first:mt-0`}>
            Your account isn’t linked to {name}. Link it to sign in with {name} as well as your password and passkeys.
          </p>
          <form method="post" action="/oidc/start" className="mt-5 space-y-5">
            <input type="hidden" name="intent" value="link" />
            <TextField
              id="field-sso-current"
              data-testid="account-sso-current-password"
              label="Current password"
              name="current"
              type="password"
              autoComplete="current-password"
              required
              maxLength={1024}
              aria-invalid={shown === 'sso-current' || undefined}
              aria-describedby={shown ? 'sso-error' : undefined}
            />
            <Button variant="secondary" data-testid="account-sso-link">
              <Link2 className="size-4" aria-hidden />
              Link {name}
            </Button>
          </form>
        </>
      ) : (
        <p className={`${mutedText} mt-6 first:mt-0`}>
          Your account has no password and isn’t linked to {name}. To link it, ask an admin to set a password first.
        </p>
      )}
    </Section>
  )
}
