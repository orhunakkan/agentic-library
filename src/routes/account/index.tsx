import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { Download, Laptop } from 'lucide-react'
import { AccessTokensSection } from '~/client/features/account/AccessTokensSection'
import {
  ACCOUNT_STATUS_MESSAGES,
  type AccountSearch,
  accountErrorMessage,
  accountSearch,
  bouncedAddresses,
  EMAIL_ERRORS,
  isDeleteError,
  isEmailError,
  isPageError,
  isPasswordError,
  newAddressHeading,
  savedNoticeFor,
} from '~/client/features/account/account-messages'
import { type Confirmation, ConfirmFirst } from '~/client/features/account/ConfirmFirst'
import { ConnectedAppsSection } from '~/client/features/account/ConnectedAppsSection'
import { LanguageSection } from '~/client/features/account/LanguageSection'
import { OpdsSection } from '~/client/features/account/OpdsSection'
import { SsoSection } from '~/client/features/account/SsoSection'
import { StorageSection } from '~/client/features/account/StorageSection'
import { signOutSubmit } from '~/client/features/account/sign-out'
import { TwoStepSection } from '~/client/features/account/TwoStepSection'
import { AccountPage, Button, DateTime, mutedText, Notice, Section, TextField } from '~/client/features/account/ui'
import { ROLE_NAMES } from '~/client/features/admin/role-names'
import { DeviceDownloads } from '~/client/features/offline/DeviceDownloads'
import { PasskeysSection } from '~/client/features/passkeys/PasskeysSection'
import { handleAccount } from '~/server/account-actions'
import { getAccountPage } from '~/server/account-functions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'

type Session = Awaited<ReturnType<typeof getAccountPage>>['sessions'][number]
type EmailState = Awaited<ReturnType<typeof getAccountPage>>['email']

export const Route = createFileRoute('/account/')({
  validateSearch: accountSearch,
  beforeLoad: ({ context }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: '/account' } })
  },
  loader: () => getAccountPage(),
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`Account`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  server: { handlers: { POST: ({ request }) => handleAccount(request) } },
  component: AccountScreen,
})

function AccountScreen() {
  const { t } = useLingui()
  const account = Route.useLoaderData()
  const confirmation: Confirmation | null = account.hasPassword
    ? null
    : { name: account.sso?.name ?? null, confirmed: account.confirmed }
  const { status, error, reason } = Route.useSearch()
  const saved = savedNoticeFor(status)
  const { username } = account
  return (
    <AccountPage eyebrow={t`Account`} title={account.username} titleTestId="account-title" nav>
      {status === 'welcome' && (
        <Notice kind="success" data-testid="account-welcome">
          <Trans>
            Welcome to Folio, <strong className="font-semibold">{username}</strong>. Your account is ready.
          </Trans>
          {account.email && !account.email.confirmed && (
            <>
              {' '}
              <Trans>
                <a
                  href="#email"
                  className="font-medium underline underline-offset-2"
                  data-testid="account-add-email-link"
                >
                  Add an email address below
                </a>{' '}
                so you can reset a forgotten password.
              </Trans>
            </>
          )}
        </Notice>
      )}
      {saved && (
        <Notice kind="success" data-testid="account-saved">
          {t(ACCOUNT_STATUS_MESSAGES[saved])}
        </Notice>
      )}
      {isPageError(error) && (
        <Notice kind="error" data-testid="account-error">
          {t(accountErrorMessage(error, reason))}
        </Notice>
      )}

      <Section id="profile" title={t`Profile`}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-8 gap-y-3 text-[15px]">
          <dt className="text-muted">
            <Trans>Username</Trans>
          </dt>
          <dd className="font-medium text-ink">{account.username}</dd>
          <dt className="text-muted">
            <Trans>Role</Trans>
          </dt>
          <dd className="font-medium text-ink">{t(ROLE_NAMES[account.role])}</dd>
        </dl>
      </Section>

      <LanguageSection
        locale={account.language.locale}
        choices={account.language.choices}
        report={account.language.report}
      />

      <StorageSection storage={account.storage} />

      <DeviceDownloads />

      <EmailSection username={account.username} email={account.email} error={error} confirmation={confirmation} />

      {confirmation ? (
        <NoPasswordSection username={account.username} error={error} reason={reason} confirmation={confirmation} />
      ) : (
        <PasswordSection username={account.username} error={error} reason={reason} />
      )}

      <PasskeysSection
        username={account.username}
        initial={account.passkeys}
        max={account.passkeyMax}
        removed={status === 'passkey-removed'}
        confirmation={confirmation}
      />

      {account.twoStep && (
        <TwoStepSection username={account.username} twoStep={account.twoStep} status={status} error={error} />
      )}

      {account.sso && <SsoSection sso={account.sso} hasPassword={account.hasPassword} status={status} error={error} />}

      <SessionsSection sessions={account.sessions} />

      <AccessTokensSection
        username={account.username}
        tokens={account.accessTokens}
        revoked={status === 'token-revoked'}
      />

      <ConnectedAppsSection
        url={account.apps.url}
        apps={account.apps.connected}
        ended={status === 'app-disconnected'}
      />

      <OpdsSection
        username={account.username}
        url={account.opds.url}
        syncUrl={account.opds.syncUrl}
        keys={account.opds.keys}
        revoked={status === 'opds-key-revoked'}
        confirmation={confirmation}
      />

      <form method="post" action="/logout" className="mt-10" onSubmit={signOutSubmit}>
        <Button variant="secondary" data-testid="account-page-sign-out">
          <Trans>Sign out</Trans>
        </Button>
      </form>

      <DataSection />

      <DeleteSection username={account.username} error={error} confirmation={confirmation} />
    </AccountPage>
  )
}

type PendingAddress = NonNullable<NonNullable<EmailState>['pending']>
type EmailError = keyof typeof EMAIL_ERRORS

function EmailSection({
  username,
  email,
  error,
  confirmation,
}: {
  username: string
  email: EmailState
  error: AccountSearch['error']
  confirmation: Confirmation | null
}) {
  const { t } = useLingui()
  /** An account with no password never typed one: it is asked to confirm again instead. */
  const shown = isEmailError(error) && !(confirmation && error === 'email-current') ? error : undefined
  if (!email)
    return (
      <Section id="email" title={t`Email`}>
        <p className={mutedText} data-testid="account-email-off">
          <Trans>
            Email isn’t set up on this server, so Folio can’t send you anything yet. If you forget your password, the
            site’s owner can reset it.
          </Trans>
        </p>
      </Section>
    )
  const { confirmed, pending } = email
  const bounced = bouncedAddresses(email)
  const heading = newAddressHeading(email)
  return (
    <Section id="email" title={t`Email`}>
      {!confirmed && !pending && (
        <p className={mutedText}>
          <Trans>
            Add an email address so you can reset your password if you forget it. Folio uses it for nothing else, and
            only once you’ve confirmed it.
          </Trans>
        </p>
      )}
      {bounced.map((address) => (
        <Notice kind="error" key={address} data-testid="account-email-bounced">
          <Trans>
            Mail to {address} bounced or was marked as spam, so Folio has stopped sending to it. Use a different
            address, or ask the site’s owner to clear it if it works again.
          </Trans>
        </Notice>
      ))}
      {shown && (
        <Notice kind="error" id="email-error" data-testid="account-email-error">
          {t(EMAIL_ERRORS[shown])}
        </Notice>
      )}
      {confirmed && (
        <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-8 gap-y-3 text-[15px] first:mt-0">
          <dt className="text-muted">
            <Trans>Email</Trans>
          </dt>
          <dd className="font-medium break-all text-ink" data-testid="account-email-confirmed">
            {confirmed.email}
          </dd>
          <dt className="text-muted">
            <Trans>Confirmed</Trans>
          </dt>
          <dd className="font-medium text-ink">
            <DateTime iso={confirmed.verifiedAt} />
          </dd>
        </dl>
      )}
      {pending && <PendingEmail pending={pending} />}
      <AddEmailForm
        username={username}
        heading={heading}
        hasConfirmed={confirmed !== null}
        shown={shown}
        confirmation={confirmation}
      />
      {confirmed && (
        <form method="post" action="/account" className="mt-8 border-t border-line pt-6">
          <input type="hidden" name="intent" value="email-remove" />
          <Button variant="secondary" data-testid="account-email-remove">
            <Trans>Remove address</Trans>
          </Button>
          <p className="mt-3 text-[13.5px] text-muted">
            <Trans>Without an address you can’t reset a forgotten password.</Trans>
          </p>
        </form>
      )}
    </Section>
  )
}

function PendingEmail({ pending }: { pending: PendingAddress }) {
  const waiting = pending.email
  return (
    <div className="mt-6 first:mt-0">
      <p className="text-[15px] leading-relaxed text-ink" data-testid="account-email-pending">
        <Trans>
          Waiting for confirmation: <strong className="font-semibold break-all">{waiting}</strong>. Open the link we
          sent within 24 hours, while signed in.
        </Trans>
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {!pending.bounced && (
          <form method="post" action="/account">
            <input type="hidden" name="intent" value="email-resend" />
            <Button variant="secondary" data-testid="account-email-resend">
              <Trans>Send it again</Trans>
            </Button>
          </form>
        )}
        <form method="post" action="/account">
          <input type="hidden" name="intent" value="email-remove" />
          <input type="hidden" name="pending" value="1" />
          <button
            type="submit"
            data-testid="account-email-cancel"
            className="inline-flex h-12 items-center rounded-xl px-3 text-[15px] font-semibold text-accent underline-offset-2 hover:underline"
          >
            <Trans>Cancel</Trans>
          </button>
        </form>
      </div>
    </div>
  )
}

function AddEmailForm({
  username,
  heading,
  hasConfirmed,
  shown,
  confirmation,
}: {
  username: string
  heading: ReturnType<typeof newAddressHeading>
  hasConfirmed: boolean
  shown: EmailError | undefined
  confirmation: Confirmation | null
}) {
  const { t } = useLingui()
  return (
    <ConfirmFirst confirmation={confirmation} next="/account#email" testId="account-email-sso-confirm">
      <form method="post" action="/account" className="mt-6 space-y-5 first:mt-0">
        {heading && <h3 className="font-display text-[17px] font-bold tracking-[-0.01em] text-ink">{t(heading)}</h3>}
        {hasConfirmed && (
          <p className="text-[14px] text-muted">
            <Trans>Your current address stays in use until you confirm the new one.</Trans>
          </p>
        )}
        <input type="hidden" name="intent" value="email-add" />
        <input type="hidden" name="username" autoComplete="username" value={username} />
        <TextField
          label={t`Email address`}
          name="email"
          type="email"
          autoComplete="email"
          required
          maxLength={254}
          aria-invalid={shown === 'email-invalid' || shown === 'email-same' || undefined}
          aria-describedby={shown ? 'email-error' : undefined}
        />
        {!confirmation && (
          <CurrentPasswordField
            id="field-email-current"
            testId="account-email-current-password"
            invalid={shown === 'email-current'}
            errorId={shown ? 'email-error' : undefined}
          />
        )}
        <Button data-testid="account-email-send">
          <Trans>Send confirmation link</Trans>
        </Button>
      </form>
    </ConfirmFirst>
  )
}

function DataSection() {
  const { t } = useLingui()
  return (
    <Section id="data" title={t`Your data`}>
      <p className={mutedText}>
        <Trans>
          Everything your account holds, in one JSON file: your highlights and notes, your handwritten Notes pages (as
          strokes), bookmarks, shelves, reading and listening places, settings, the details of your private books and
          audiobooks (with their chapters), your sessions and your account’s activity. Your books’ text, pictures and
          audio aren’t in this file: download each book as an EPUB, and each audiobook’s files, from its page.
        </Trans>
      </p>
      <a
        href="/account/export"
        download
        data-testid="account-download-data"
        className="mt-5 inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-5 text-[15px] font-semibold text-ink transition hover:border-accent-line hover:bg-panel"
      >
        <Download className="size-4" aria-hidden />
        <Trans>Download your data</Trans>
      </a>
      <p className="mt-4 text-[13.5px] text-muted">
        <Trans>
          Highlights and notes are also on the{' '}
          <Link
            to="/account/highlights"
            data-testid="account-highlights-link"
            className="font-medium text-accent underline-offset-2 hover:underline"
          >
            Highlights
          </Link>{' '}
          page as Markdown.
        </Trans>
      </p>
    </Section>
  )
}

function DeleteSection({
  username,
  error,
  confirmation,
}: {
  username: string
  error: AccountSearch['error']
  confirmation: Confirmation | null
}) {
  const { t } = useLingui()
  const shown = isDeleteError(error) && !(confirmation && error === 'delete-current') ? error : undefined
  return (
    <Section id="delete" title={t`Delete account`}>
      <p className={mutedText}>
        <Trans>
          This deletes your account and everything in it for good: highlights, notes, bookmarks, shelves, private books,
          your saved API key and every session. Download your data first if you want a copy. It can’t be undone.
        </Trans>
      </p>
      {shown && (
        <Notice kind="error" id="delete-error" data-testid="account-delete-error">
          {t(accountErrorMessage(shown, undefined))}
        </Notice>
      )}
      <ConfirmFirst confirmation={confirmation} next="/account#delete" testId="account-delete-sso-confirm">
        <form method="post" action="/account" className="mt-5 space-y-5">
          <input type="hidden" name="intent" value="delete-account" />
          <input type="hidden" name="username" autoComplete="username" value={username} />
          {!confirmation && (
            <CurrentPasswordField
              id="field-delete-current"
              testId="account-delete-current-password"
              invalid={shown === 'delete-current'}
              errorId={shown ? 'delete-error' : undefined}
            />
          )}
          <Button variant="danger" data-testid="account-delete">
            <Trans>Delete my account</Trans>
          </Button>
        </form>
      </ConfirmFirst>
    </Section>
  )
}

/**
 * An account made by single sign-on has no password to change. It can set one once it confirms with single sign-on,
 * and an admin can set one on the Users page.
 */
function NoPasswordSection({
  username,
  error,
  reason,
  confirmation,
}: {
  username: string
  error: AccountSearch['error']
  reason: AccountSearch['reason']
  confirmation: Confirmation
}) {
  const { t } = useLingui()
  const shown = error === 'mismatch' || error === 'policy' ? error : undefined
  return (
    <Section id="password" title={t`Password`}>
      <p className={mutedText}>
        <Trans>Signs in with single sign-on only.</Trans>
      </p>
      <ConfirmFirst confirmation={confirmation} next="/account#password" testId="account-password-sso-confirm">
        {shown && (
          <Notice kind="error" id="password-error" data-testid="account-password-error">
            {t(accountErrorMessage(shown, reason))}
          </Notice>
        )}
        <form method="post" action="/account" className="mt-5 space-y-5">
          <input type="hidden" name="intent" value="change-password" />
          <input type="hidden" name="username" autoComplete="username" value={username} />
          <NewPasswordFields error={shown} />
          <Button data-testid="account-password-set">
            <Trans>Set password</Trans>
          </Button>
        </form>
      </ConfirmFirst>
    </Section>
  )
}

function PasswordSection({
  username,
  error,
  reason,
}: {
  username: string
  error: AccountSearch['error']
  reason: AccountSearch['reason']
}) {
  const { t } = useLingui()
  return (
    <Section id="password" title={t`Change password`}>
      {isPasswordError(error) && (
        <Notice kind="error" id="password-error" data-testid="account-password-error">
          {t(accountErrorMessage(error, reason))}
        </Notice>
      )}
      <form method="post" action="/account" className="space-y-5">
        <input type="hidden" name="intent" value="change-password" />
        <input type="hidden" name="username" autoComplete="username" value={username} />
        <TextField
          label={t`Current password`}
          name="current"
          type="password"
          data-testid="account-current-password"
          autoComplete="current-password"
          required
          aria-invalid={error === 'current' || undefined}
          aria-describedby={error === 'current' ? 'password-error' : undefined}
        />
        <NewPasswordFields error={error} />
        <p className="text-[13.5px] text-muted">
          <Trans>Changing it signs out every other session.</Trans>
        </p>
        <Button data-testid="account-change-password">
          <Trans>Change password</Trans>
        </Button>
      </form>
    </Section>
  )
}

/** The current password field that confirms a sensitive account change, marked when it was wrong. */
function CurrentPasswordField({
  id,
  testId,
  invalid,
  errorId,
}: {
  id: string
  testId: string
  invalid: boolean
  errorId: string | undefined
}) {
  const { t } = useLingui()
  return (
    <TextField
      id={id}
      data-testid={testId}
      label={t`Current password`}
      name="current"
      type="password"
      autoComplete="current-password"
      required
      maxLength={1024}
      aria-invalid={invalid || undefined}
      aria-describedby={errorId}
    />
  )
}

/** The new password, twice, marked when it was refused or the two didn't match. */
function NewPasswordFields({ error }: { error: AccountSearch['error'] }) {
  const { t } = useLingui()
  return (
    <>
      <TextField
        label={t`New password`}
        name="password"
        data-testid="account-new-password"
        type="password"
        autoComplete="new-password"
        hint={t`At least 15 characters. A few unrelated words make a good one.`}
        required
        minLength={15}
        maxLength={256}
        aria-invalid={error === 'policy' || error === 'mismatch' || undefined}
      />
      <TextField
        label={t`Repeat new password`}
        name="confirm"
        data-testid="account-confirm-password"
        type="password"
        autoComplete="new-password"
        required
        aria-invalid={error === 'mismatch' || undefined}
      />
    </>
  )
}

function SessionsSection({ sessions }: { sessions: Session[] }) {
  const { t } = useLingui()
  const others = sessions.filter((s) => !s.current).length
  /** The browser and system, named in the page's language. */
  const deviceName = ({ browser, os }: Session) =>
    browser && os ? t`${browser} on ${os}` : (browser ?? os ?? t`Unknown device`)
  return (
    <Section id="sessions" title={t`Sessions`}>
      <ul className="divide-y divide-line">
        {sessions.map((session) => (
          <li
            key={`${session.createdAt}-${session.browser}-${session.os}`}
            data-testid="account-session"
            data-key={`${session.createdAt}-${session.browser}-${session.os}`}
            className="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
          >
            <Laptop className="mt-0.5 size-5 shrink-0 text-subtle" aria-hidden />
            <div className="min-w-0 text-[14.5px]">
              <p className="font-medium text-ink">
                {deviceName(session)}
                {session.current && (
                  <span
                    data-testid="account-session-current"
                    className="ml-2 rounded-[4px] bg-accent-soft px-1.5 py-0.5 text-[11px] font-bold tracking-[0.08em] text-accent uppercase"
                  >
                    <Trans>This device</Trans>
                  </span>
                )}
              </p>
              <p className="text-muted">
                <Trans>
                  Last active <DateTime iso={session.lastSeenAt} />
                </Trans>
                {session.ip && <> · {session.ip}</>}
              </p>
            </div>
          </li>
        ))}
      </ul>
      {others > 0 && (
        <form method="post" action="/account" className="mt-5">
          <input type="hidden" name="intent" value="revoke-others" />
          <Button variant="secondary" data-testid="account-sign-out-others">
            <Trans>Sign out everywhere else</Trans>
          </Button>
        </form>
      )}
    </Section>
  )
}
