import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { LIMITED_MESSAGE, tokenScopeMessage } from '~/client/features/account/access-token-text'
import { CONFIRM_AGAIN, FAILED_MESSAGE, WRONG_PASSWORD_MESSAGE } from '~/client/features/account/account-messages'
import { ConfirmFirst } from '~/client/features/account/ConfirmFirst'
import { useSubmitOnce } from '~/client/features/account/submit-once'
import { AccountPage, Button, mutedText, Notice, TextField } from '~/client/features/account/ui'
import type { ConsentError, ConsentShown } from '~/server/oauth/authorize'

const PAGE = '/oauth/authorize'
const PROBLEM = 'oauth-consent-problem'

type Ask = Extract<ConsentShown, { kind: 'ask' }>

const ERROR_MESSAGES: Record<ConsentError, MessageDescriptor> = {
  request: msg`Folio can’t use this request. Go back to the app and connect again from there.`,
  'too-long': msg`The app sent an address too long for Folio to use. Nothing was connected.`,
  limited: msg`You’ve opened this page many times in a few minutes. Wait 15 minutes, then connect again from the app.`,
  unavailable: FAILED_MESSAGE,
}

const SCOPE_DETAILS = {
  read: msg`See your books, highlights, cards, notes, shelves and where you are, search your library, and ask about your books on your own AI key.`,
  write: msg`That, and save highlights, change them, their notes and tags, save articles, and make shelves and change what’s on them. It can’t delete your books, highlights or articles, but a note it replaces is gone.`,
}

/**
 * What an app sends a reader to: who wants in, to which account and with what, and the password that lets it. Plain
 * forms, so it works without JavaScript. The app's host leads, as its name is whatever it chose.
 */
export function ConsentPage({ shown }: { shown: ConsentShown }) {
  const { t } = useLingui()
  if (shown.kind === 'error')
    return (
      <AccountPage eyebrow={t`Connect an app`} title={t`Nothing was connected`} titleTestId="oauth-consent-title">
        <Notice kind="error" data-testid="oauth-consent-error">
          {t(ERROR_MESSAGES[shown.problem])}
        </Notice>
      </AccountPage>
    )
  if (shown.kind === 'fault') return <FaultPage shown={shown} />
  const { clientHost, returnHost, username } = shown
  return (
    <AccountPage
      eyebrow={t`Connect an app`}
      title={t`${clientHost} wants to connect to your Folio library`}
      titleTestId="oauth-consent-title"
    >
      <div data-testid="oauth-consent" className="mt-8 max-w-[520px]">
        {shown.loopback ? (
          <Notice kind="warning" data-testid="oauth-consent-loopback">
            <Trans>Only continue if you started this from an app on this computer.</Trans>
          </Notice>
        ) : (
          returnHost !== clientHost && (
            <Notice kind="warning" data-testid="oauth-consent-elsewhere">
              <Trans>
                It sends you back to {returnHost}, which isn’t {clientHost}. Only continue if you know both.
              </Trans>
            </Notice>
          )
        )}
        <dl className="mt-6 space-y-3 text-[15px]">
          <Fact name={t`It calls itself`} testId="oauth-consent-name">
            {/** Whatever the app chose, so it is kept apart from the page's own words, and from turning them around. */}
            <bdi>{shown.name}</bdi>
          </Fact>
          <Fact name={t`Its address`} testId="oauth-consent-client">
            {shown.clientId}
          </Fact>
          <Fact name={t`Your account`} testId="oauth-consent-account">
            {username}
          </Fact>
          <Fact name={t`You’ll go back to`} testId="oauth-consent-return">
            {returnHost}
          </Fact>
        </dl>
        {shown.problem && (
          <Notice kind="error" id={PROBLEM} data-testid="oauth-consent-problem">
            {t(problemMessage(shown))}
          </Notice>
        )}
        <ConfirmFirst confirmation={shown.confirmation} next={`${PAGE}${shown.request}`} testId="oauth-consent-confirm">
          <AllowForm shown={shown} />
        </ConfirmFirst>
        <form method="post" action={PAGE} className="mt-3">
          <input type="hidden" name="intent" value="cancel" />
          <input type="hidden" name="request" value={shown.request} />
          <Button variant="secondary" data-testid="oauth-consent-cancel">
            <Trans>Cancel</Trans>
          </Button>
        </form>
        <p className={`${mutedText} mt-8`}>
          <Trans>
            What it reads goes to {clientHost}, under that service’s own terms. You can disconnect it on your account
            page at any time.
          </Trans>
        </p>
      </div>
    </AccountPage>
  )
}

function Fact({ name, testId, children }: { name: string; testId: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted">{name}</dt>
      <dd className="font-medium wrap-anywhere text-ink" data-testid={testId}>
        {children}
      </dd>
    </div>
  )
}

/** A request with something wrong in it: the reader goes back themselves, so nobody is sent on by a link to Folio. */
function FaultPage({ shown: { clientHost, returnHost, back } }: { shown: Extract<ConsentShown, { kind: 'fault' }> }) {
  const { t } = useLingui()
  return (
    <AccountPage eyebrow={t`Connect an app`} title={t`Nothing was connected`} titleTestId="oauth-consent-title">
      <Notice kind="error" data-testid="oauth-consent-error">
        <Trans>The app at {clientHost} asked to connect in a way Folio doesn’t support.</Trans>
      </Notice>
      <p className="mt-6 text-[15px]">
        <a
          href={back}
          rel="noreferrer"
          data-testid="oauth-consent-back"
          className="font-medium wrap-anywhere text-accent underline-offset-2 hover:underline"
        >
          <Trans>Go back to {returnHost}</Trans>
        </a>
      </p>
    </AccountPage>
  )
}

function problemMessage({ problem, confirmation }: Ask): MessageDescriptor {
  if (problem === 'locked') return LIMITED_MESSAGE
  return confirmation ? CONFIRM_AGAIN : WRONG_PASSWORD_MESSAGE
}

/** What the app may do, and the password that lets it. */
function AllowForm({ shown }: { shown: Ask }) {
  const { t } = useLingui()
  const submitOnce = useSubmitOnce()
  const scopes = shown.asksWrite ? (['read', 'write'] as const) : (['read'] as const)
  const wrong = shown.problem === 'current'
  return (
    <form
      method="post"
      action={PAGE}
      onSubmit={submitOnce}
      className="mt-6 space-y-5"
      data-testid="oauth-consent-allow-form"
    >
      <input type="hidden" name="intent" value="allow" />
      <input type="hidden" name="request" value={shown.request} />
      <fieldset>
        <legend className="text-[14px] font-medium text-ink">
          <Trans>What it may do</Trans>
        </legend>
        <div className="mt-2 space-y-1">
          {scopes.map((scope) => (
            <label key={scope} className="flex min-h-11 items-start gap-2.5 py-2 text-[15px] text-ink">
              <input
                type="radio"
                name="scope"
                value={scope}
                defaultChecked={scope === shown.scope}
                data-testid="oauth-consent-scope"
                data-key={scope}
                aria-labelledby={`oauth-consent-${scope}`}
                aria-describedby={`oauth-consent-${scope}-detail`}
                className="mt-1 size-4 shrink-0 accent-[var(--color-accent)]"
              />
              <span>
                <span id={`oauth-consent-${scope}`} className="font-medium">
                  {t(tokenScopeMessage(scope))}
                </span>
                <span id={`oauth-consent-${scope}-detail`} className="block text-[14px] leading-relaxed text-muted">
                  {t(SCOPE_DETAILS[scope])}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {!shown.confirmation && (
        <>
          <input type="hidden" name="username" autoComplete="username" value={shown.username} />
          <TextField
            id="field-consent-current"
            data-testid="oauth-consent-password"
            label={t`Current password`}
            name="current"
            type="password"
            autoComplete="current-password"
            required
            maxLength={1024}
            aria-invalid={wrong || undefined}
            aria-describedby={shown.problem ? PROBLEM : undefined}
          />
        </>
      )}
      <Button data-testid="oauth-consent-allow">
        <Trans>Allow</Trans>
      </Button>
    </form>
  )
}
