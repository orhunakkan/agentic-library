import type { MessageDescriptor } from '@lingui/core'
import { Trans, useLingui } from '@lingui/react/macro'
import { KeyRound } from 'lucide-react'
import { type FormEvent, useEffect, useState } from 'react'
import { formatShortDate } from '~/shared/i18n/intl-format'
import type { PasskeyView } from '~/shared/passkeys/passkeys'
import { ACCOUNT_STATUS_MESSAGES } from '../account/account-messages'
import { type Confirmation, ConfirmFirst } from '../account/ConfirmFirst'
import { AccountActionRow, Button, mutedText, Notice, Section, TextField } from '../account/ui'
import { ADDED_MESSAGE, addProblemMessage, QUOTA_MESSAGE } from './passkey-problems'
import { addPasskey } from './passkeys-client'
import { canUsePasskeys } from './support'

interface AddProblem {
  message: MessageDescriptor
  password: boolean
}

function statusMessage({ added, removed }: { added: boolean; removed: boolean }): MessageDescriptor | null {
  if (added) return ADDED_MESSAGE
  if (removed) return ACCOUNT_STATUS_MESSAGES['passkey-removed']
  return null
}

function PasskeyList({ passkeys }: { passkeys: PasskeyView[] }) {
  const { t, i18n } = useLingui()
  if (passkeys.length === 0)
    return (
      <p className="mt-5 text-[15px] text-ink" data-testid="passkey-empty">
        <Trans>No passkeys yet.</Trans>
      </p>
    )
  return (
    <ul className="mt-5 divide-y divide-line" aria-label={t`Your passkeys`}>
      {passkeys.map((passkey) => {
        const { name } = passkey
        const addedOn = formatShortDate(i18n.locale, passkey.createdAt)
        const used = passkey.lastUsedAt && formatShortDate(i18n.locale, passkey.lastUsedAt)
        return (
          <AccountActionRow
            key={passkey.id}
            icon={KeyRound}
            testId="passkey"
            itemId={passkey.id}
            action={{
              intent: 'passkey-remove',
              field: 'passkey',
              testId: 'passkey-remove',
              ariaLabel: t`Remove ${name}, added ${addedOn}`,
              label: <Trans>Remove</Trans>,
            }}
          >
            <p className="font-medium break-words text-ink" data-testid="passkey-name">
              {passkey.name}
            </p>
            <p className="text-muted">
              {used ? t`Added ${addedOn} · Last used ${used}` : t`Added ${addedOn} · Never used`}
            </p>
          </AccountActionRow>
        )
      })}
    </ul>
  )
}

function AddPasskeyArea({
  username,
  full,
  supported,
  confirmation,
  confirmUsed,
  open,
  busy,
  problem,
  onOpen,
  onSubmit,
}: {
  username: string
  full: boolean
  supported: boolean | null
  confirmation: Confirmation | null
  confirmUsed: boolean
  open: boolean
  busy: boolean
  problem: AddProblem | null
  onOpen: () => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}) {
  const { t } = useLingui()
  if (full)
    return (
      <p className={mutedText} data-testid="passkey-quota">
        {t(QUOTA_MESSAGE)}
      </p>
    )
  if (supported === false)
    return (
      <p className={mutedText} data-testid="passkey-unsupported">
        <Trans>This browser can’t make passkeys.</Trans>
      </p>
    )
  if (!supported) return null
  if (confirmation && (!confirmation.confirmed || confirmUsed))
    return (
      <ConfirmFirst
        confirmation={{ ...confirmation, confirmed: false }}
        next="/account#passkeys"
        testId="passkey-sso-confirm"
      />
    )
  if (!open)
    return (
      <Button type="button" variant="secondary" data-testid="passkey-add" onClick={onOpen}>
        <KeyRound className="size-4" aria-hidden />
        <Trans>Add a passkey</Trans>
      </Button>
    )
  return (
    <form onSubmit={onSubmit} className="space-y-5">
      <input type="hidden" name="username" autoComplete="username" value={username} />
      {problem?.password && (
        <Notice kind="error" id="passkey-password-error" data-testid="passkey-password-error">
          {t(problem.message)}
        </Notice>
      )}
      {!confirmation && (
        <TextField
          id="field-passkey-current"
          data-testid="passkey-current-password"
          label={t`Current password`}
          name="current"
          type="password"
          autoComplete="current-password"
          required
          maxLength={1024}
          autoFocus
          aria-invalid={problem?.password || undefined}
          aria-describedby={problem?.password ? 'passkey-password-error' : undefined}
        />
      )}
      <Button disabled={busy} data-testid="passkey-continue">
        {busy ? t`Waiting for your passkey…` : t`Continue`}
      </Button>
    </form>
  )
}

export function PasskeysSection({
  username,
  initial,
  max,
  removed,
  confirmation = null,
}: {
  username: string
  initial: PasskeyView[]
  max: number
  /** Whether the page came back from removing a passkey, which the section says. */
  removed: boolean
  /** For an account with no password: how it confirms instead. */
  confirmation?: Confirmation | null
}) {
  const { t } = useLingui()
  const [passkeys, setPasskeys] = useState(initial)
  const [supported, setSupported] = useState<boolean | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [added, setAdded] = useState(false)
  const [problem, setProblem] = useState<AddProblem | null>(null)
  /** A confirmation covers one change: once used, or lapsed, the reader confirms again. */
  const [confirmUsed, setConfirmUsed] = useState(false)
  useEffect(() => setSupported(canUsePasskeys()), [])
  useEffect(() => setPasskeys(initial), [initial])

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const password = new FormData(form).get('current')
    setBusy(true)
    setProblem(null)
    setAdded(false)
    const result = await addPasskey(typeof password === 'string' ? password : '', navigator.credentials)
    setBusy(false)
    const passwordRefused = !result.ok && result.problem.kind === 'server' && result.problem.code === 'password'
    if (confirmation && (result.ok || passwordRefused)) setConfirmUsed(true)
    if (result.ok) {
      setPasskeys((list) => [result.value, ...list])
      setOpen(false)
      setAdded(true)
      return
    }
    if (confirmation && passwordRefused) return
    const message = addProblemMessage(result.problem)
    if (message) setProblem({ message, password: passwordRefused })
  }

  const status = statusMessage({ added, removed })

  return (
    <Section id="passkeys" title={t`Passkeys`}>
      <p className={mutedText}>
        {confirmation
          ? t`Sign in with Face ID, Touch ID, Windows Hello, your phone or a security key.`
          : t`Sign in with Face ID, Touch ID, Windows Hello, your phone or a security key instead of your password. Your password keeps working.`}
      </p>
      {status && (
        <Notice kind="success" data-testid="passkey-saved">
          {t(status)}
        </Notice>
      )}
      <PasskeyList passkeys={passkeys} />
      {problem && !problem.password && (
        <Notice kind="error" id="passkey-add-error" data-testid="passkey-add-error">
          {t(problem.message)}
        </Notice>
      )}
      <div className="mt-6 border-t border-line pt-6">
        <AddPasskeyArea
          username={username}
          full={passkeys.length >= max}
          supported={supported}
          confirmation={confirmation}
          confirmUsed={confirmUsed}
          open={open}
          busy={busy}
          problem={problem}
          onOpen={() => setOpen(true)}
          onSubmit={add}
        />
      </div>
    </Section>
  )
}
