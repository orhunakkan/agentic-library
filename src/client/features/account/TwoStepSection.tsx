import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { ShieldCheck } from 'lucide-react'
import type { TwoStepShown } from '~/server/totp/actions'
import type { TwoStepView } from '~/server/totp/view'
import {
  ACCOUNT_STATUS_MESSAGES,
  type AccountError,
  type AccountStatus,
  isTwoStepError,
  TWO_STEP_ERRORS,
} from './account-messages'
import { useSubmitOnce } from './submit-once'
import { Button, DateTime, mutedText, Notice, Section, TextField } from './ui'

const ACTION = '/account/two-step'
const ERROR_ID = 'two-step-error'

/**
 * The account page's two-step sign-in: turn it on with the password, or, once it is on, get new recovery codes or
 * turn it off with the password and a code. Each form posts to the two-step page, which shows what can be read only
 * once.
 */
export function TwoStepSection({
  username,
  twoStep,
  status,
  error,
}: {
  username: string
  twoStep: TwoStepView
  status: AccountStatus | undefined
  error: AccountError | undefined
}) {
  const { t } = useLingui()
  const submitOnce = useSubmitOnce()
  const shown = isTwoStepError(error) ? error : undefined
  const describedBy = shown ? ERROR_ID : undefined
  return (
    <Section id="two-step" title={t`Two-step sign-in`} data-testid="two-step-section">
      <p className={mutedText}>
        <Trans>
          After your password, Folio also asks for a six-digit code from an authenticator app on your phone, so a stolen
          password isn’t enough to sign in. Passkeys and single sign-on don’t ask for a code: a passkey already proves
          it’s you, and single sign-on has its own checks.
        </Trans>
      </p>
      {status === 'two-step-off' && (
        <Notice kind="success" data-testid="two-step-status">
          {t(ACCOUNT_STATUS_MESSAGES[status])}
        </Notice>
      )}
      {shown && (
        <Notice kind="error" id={ERROR_ID} data-testid="two-step-error">
          {t(TWO_STEP_ERRORS[shown])}
        </Notice>
      )}
      {twoStep.since && (
        <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-8 gap-y-3 text-[15px]">
          <dt className="text-muted">
            <Trans>On since</Trans>
          </dt>
          <dd className="font-medium text-ink" data-testid="two-step-since">
            <DateTime iso={twoStep.since} />
          </dd>
          <dt className="text-muted">
            <Trans>Recovery codes left</Trans>
          </dt>
          <dd className="font-medium text-ink" data-testid="two-step-codes-left">
            {twoStep.recoveryCodesLeft}
          </dd>
        </dl>
      )}
      <form method="post" action={ACTION} onSubmit={submitOnce} className="mt-6 space-y-5">
        <input type="hidden" name="username" autoComplete="username" value={username} />
        <TextField
          id="field-two-step-current"
          data-testid="two-step-current-password"
          label={t`Current password`}
          name="current"
          type="password"
          autoComplete="current-password"
          required
          maxLength={1024}
          aria-invalid={shown === 'two-step-current' || undefined}
          aria-describedby={describedBy}
        />
        {twoStep.since ? (
          <>
            <TextField
              id="field-two-step-code"
              data-testid="two-step-code"
              label={t`Code`}
              hint={t`Six digits from your authenticator app, or a recovery code.`}
              name="code"
              autoComplete="one-time-code"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              maxLength={64}
              aria-invalid={shown === 'two-step-code' || undefined}
              aria-describedby={describedBy}
            />
            <div className="flex flex-wrap gap-3">
              <Button variant="secondary" name="intent" value="renew" data-testid="two-step-renew">
                <Trans>New recovery codes</Trans>
              </Button>
              <Button variant="danger" name="intent" value="turn-off" data-testid="two-step-turn-off">
                <Trans>Turn off</Trans>
              </Button>
            </div>
          </>
        ) : (
          <Button variant="secondary" name="intent" value="start" data-testid="two-step-turn-on">
            <ShieldCheck className="size-4" aria-hidden />
            <Trans>Turn on</Trans>
          </Button>
        )}
      </form>
    </Section>
  )
}

/** Said above the recovery codes: what just happened. */
const CODES_READY: Record<'on' | 'renewed', MessageDescriptor> = {
  on: msg`Two-step sign-in is on.`,
  renewed: msg`These are your new recovery codes. The old ones no longer work.`,
}

/** The secret in groups of four letters, as it is easier to type; every app ignores the spaces. */
const inFours = (secret: string) => secret.match(/.{1,4}/g)?.join(' ') ?? secret

/** The two-step page's one step: connect the authenticator app, or save the recovery codes. */
export function TwoStepStep({ shown }: { shown: TwoStepShown }) {
  return shown.step === 'setup' ? <Setup setup={shown} /> : <RecoveryCodes codes={shown} />
}

function Setup({ setup }: { setup: Extract<TwoStepShown, { step: 'setup' }> }) {
  const { t } = useLingui()
  const submitOnce = useSubmitOnce()
  const { qr, secret, wrong } = setup
  return (
    <Section id="two-step" title={t`Connect your authenticator app`}>
      <p className={mutedText}>
        <Trans>Scan this with an authenticator app on your phone, then type the six-digit code it shows.</Trans>
      </p>
      <svg
        role="img"
        aria-label={t`QR code for your authenticator app`}
        viewBox={`0 0 ${qr.size} ${qr.size}`}
        shapeRendering="crispEdges"
        className="mt-5 w-full max-w-[240px] rounded-xl [forced-color-adjust:none]"
        data-testid="two-step-qr"
      >
        <rect width={qr.size} height={qr.size} fill="#fff" />
        <path d={qr.path} fill="#000" />
      </svg>
      <p className={`${mutedText} mt-5`}>
        <Trans>Can’t scan it? Type this key into the app instead:</Trans>
      </p>
      <code className="mt-2 block font-mono text-[15px] break-words text-ink" data-testid="two-step-secret">
        {inFours(secret)}
      </code>
      {wrong && (
        <Notice kind="error" id={ERROR_ID} data-testid="two-step-error">
          <Trans>
            That code doesn’t match. Check that your phone’s clock is right, then type the code it shows now.
          </Trans>
        </Notice>
      )}
      <form method="post" action={ACTION} onSubmit={submitOnce} className="mt-6 max-w-[420px] space-y-5">
        <input type="hidden" name="intent" value="confirm" />
        <input type="hidden" name="secret" value={secret} />
        <TextField
          id="field-two-step-code"
          data-testid="two-step-code"
          label={t`Code from the app`}
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          maxLength={16}
          aria-invalid={wrong || undefined}
          aria-describedby={wrong ? ERROR_ID : undefined}
        />
        <Button data-testid="two-step-confirm">
          <Trans>Turn on two-step sign-in</Trans>
        </Button>
      </form>
    </Section>
  )
}

function RecoveryCodes({ codes }: { codes: Extract<TwoStepShown, { step: 'codes' }> }) {
  const { t } = useLingui()
  return (
    <Section id="two-step" title={t`Save your recovery codes`}>
      <Notice kind="success" data-testid="two-step-status">
        {t(CODES_READY[codes.renewed ? 'renewed' : 'on'])}
      </Notice>
      <p className={`${mutedText} mt-5`}>
        <Trans>
          Each code signs you in once, with your password, when you don’t have your phone. Keep them somewhere safe,
          such as your password manager or on paper. Folio can’t show them again.
        </Trans>
      </p>
      <ul
        className="mt-5 grid max-w-[420px] grid-cols-2 gap-x-8 gap-y-2 font-mono text-[16px] text-ink"
        data-testid="two-step-recovery-codes"
      >
        {codes.codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      {/** A full page load rather than a router link, so the browser drops this page and its codes. */}
      <a
        href="/account#two-step"
        data-testid="two-step-done"
        className="mt-6 inline-flex h-12 items-center rounded-xl bg-accent-fill px-5 text-[15px] font-semibold text-on-accent transition hover:brightness-105"
      >
        <Trans>I’ve saved them</Trans>
      </a>
    </Section>
  )
}
