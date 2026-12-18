import { Trans, useLingui } from '@lingui/react/macro'
import { Link2 } from 'lucide-react'
import {
  ACCOUNT_STATUS_MESSAGES,
  type AccountError,
  type AccountStatus,
  isSsoError,
  SSO_ERRORS,
} from './account-messages'
import { Button, DateTime, mutedText, Notice, Section, TextField } from './ui'

/** The account page's single sign-on, as `getAccountPage` sends it. */
export interface SsoState {
  name: string
  identity: { email: string | null; createdAt: string; lastUsedAt: string | null } | null
}

type SsoIdentity = NonNullable<SsoState['identity']>

function LinkedSso({ name, identity, hasPassword }: { name: string; identity: SsoIdentity; hasPassword: boolean }) {
  const { t } = useLingui()
  return (
    <>
      <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-8 gap-y-3 text-[15px] first:mt-0">
        <dt className="text-muted">
          <Trans>Provider</Trans>
        </dt>
        <dd className="font-medium text-ink">{name}</dd>
        <dt className="text-muted">
          <Trans>Email</Trans>
        </dt>
        <dd className="font-medium break-all text-ink" data-testid="account-sso-email">
          {identity.email ?? t`Not shared`}
        </dd>
        <dt className="text-muted">
          <Trans>Linked</Trans>
        </dt>
        <dd className="font-medium text-ink">
          <DateTime iso={identity.createdAt} />
        </dd>
        <dt className="text-muted">
          <Trans>Last used</Trans>
        </dt>
        <dd className="font-medium text-ink">
          {identity.lastUsedAt ? <DateTime iso={identity.lastUsedAt} /> : t`Never`}
        </dd>
      </dl>
      {hasPassword ? (
        <form method="post" action="/account" className="mt-6">
          <input type="hidden" name="intent" value="sso-unlink" />
          <Button variant="secondary" data-testid="account-sso-unlink">
            <Trans>Unlink</Trans>
          </Button>
        </form>
      ) : (
        <p className={`${mutedText} mt-6`}>
          <Trans>Your account has no password, so it confirms changes with {name}. Set a password to unlink it.</Trans>
        </p>
      )}
    </>
  )
}

function UnlinkedSso({
  name,
  hasPassword,
  shown,
}: {
  name: string
  hasPassword: boolean
  shown: AccountError | undefined
}) {
  const { t } = useLingui()
  if (!hasPassword)
    return (
      <p className={`${mutedText} mt-6 first:mt-0`}>
        <Trans>
          Your account has no password and isn’t linked to {name}. To link it, ask an admin to set a password first.
        </Trans>
      </p>
    )
  return (
    <>
      <p className={`${mutedText} mt-6 first:mt-0`}>
        <Trans>
          Your account isn’t linked to {name}. Link it to sign in with {name} as well as your password and passkeys.
        </Trans>
      </p>
      <form method="post" action="/oidc/start" className="mt-5 space-y-5">
        <input type="hidden" name="intent" value="link" />
        <TextField
          id="field-sso-current"
          data-testid="account-sso-current-password"
          label={t`Current password`}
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
          <Trans>Link {name}</Trans>
        </Button>
      </form>
    </>
  )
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
  const { t } = useLingui()
  const shown = isSsoError(error) ? error : undefined
  const said = status === 'sso-linked' || status === 'sso-unlinked' ? t(ACCOUNT_STATUS_MESSAGES[status]) : null
  const { name, identity } = sso
  return (
    <Section id="sso" title={t`Single sign-on`}>
      {said && (
        <Notice kind="success" data-testid="account-sso-status">
          {said}
        </Notice>
      )}
      {shown && (
        <Notice kind="error" id="sso-error" data-testid="account-sso-error">
          {t(SSO_ERRORS[shown])}
        </Notice>
      )}
      {identity ? (
        <LinkedSso name={name} identity={identity} hasPassword={hasPassword} />
      ) : (
        <UnlinkedSso name={name} hasPassword={hasPassword} shown={shown} />
      )}
    </Section>
  )
}
