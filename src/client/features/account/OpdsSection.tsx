import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useRouter } from '@tanstack/react-router'
import { BookDown, KeySquare } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { ShownOnce } from '~/client/features/admin/PasswordPanel'
import { type ChangeResult, post, readChange } from '~/client/lib/post'
import { formatShortDate } from '~/shared/i18n/intl-format'
import { MAX_OPDS_KEYS } from '~/shared/opds/limits'
import { LIMITED_MESSAGE, NETWORK_MESSAGE, SHOWN_ONCE } from './access-token-text'
import { FAILED_MESSAGE, WRONG_PASSWORD_MESSAGE } from './account-messages'
import { type Confirmation, ConfirmFirst } from './ConfirmFirst'
import { Button, mutedText, Notice, Section, TextField } from './ui'

export interface OpdsKeyItem {
  id: string
  name: string
  createdAt: string
  lastUsedAt: string | null
  /** Whether KOReader's progress sync takes it: false for a key made before sync. */
  sync: boolean
}

/** The server's refusals of a new key that the form tells apart; any other is `failed`. */
const REFUSALS = ['invalid_credentials', 'limited', 'quota', 'invalid', 'signed_out'] as const
type Problem = (typeof REFUSALS)[number] | 'network' | 'failed'

const max = MAX_OPDS_KEYS
const QUOTA_MESSAGE = msg`You have ${max} keys. Revoke one to make another.`

const PROBLEM_MESSAGES: Record<Problem, MessageDescriptor> = {
  invalid_credentials: WRONG_PASSWORD_MESSAGE,
  limited: LIMITED_MESSAGE,
  quota: QUOTA_MESSAGE,
  invalid: msg`Give the key a name of up to 60 characters.`,
  signed_out: msg`You’ve been signed out. Sign in again to make a key.`,
  network: NETWORK_MESSAGE,
  failed: FAILED_MESSAGE,
}

/** When a key was made and last used, as its row says it, the days as a page in `locale` writes them. */
function keyDates(key: OpdsKeyItem, locale: string): MessageDescriptor {
  const made = formatShortDate(locale, key.createdAt)
  if (!key.lastUsedAt) return msg`Made ${made} · Never used`
  const used = formatShortDate(locale, key.lastUsedAt)
  return msg`Made ${made} · Last used ${used}`
}

/**
 * The account page's e-reader keys: the OPDS catalogue's address and the username to give an e-reader app, the
 * reader's keys with a Revoke form each, a form to make one, which shows the new key once, and how to set up
 * KOReader's progress sync with the same username and a key.
 */
export function OpdsSection({
  username,
  url,
  syncUrl,
  keys,
  revoked,
  confirmation,
}: {
  username: string
  url: string
  /** The address KOReader's progress sync takes as its custom sync server. */
  syncUrl: string
  keys: OpdsKeyItem[]
  revoked: boolean
  /** For an account with no password: how it confirms instead. */
  confirmation: Confirmation | null
}) {
  const { t, i18n } = useLingui()
  const router = useRouter()
  return (
    <Section id="e-readers" title={t`E-readers (OPDS)`}>
      <p className={mutedText}>
        <Trans>
          Browse and download your books from an e-reader app such as KOReader, Thorium, Readest or Foliate. Add an OPDS
          catalogue with this address, your username, and a key you make here as the password. It lists only your own
          books and articles.
        </Trans>
      </p>
      <dl className="mt-5 grid grid-cols-[auto_1fr] gap-x-8 gap-y-3 text-[15px]">
        <dt className="text-muted">
          <Trans>Address</Trans>
        </dt>
        <dd className="font-mono text-[14px] break-all text-ink" data-testid="opds-url">
          {url}
        </dd>
        <dt className="text-muted">
          <Trans>Username</Trans>
        </dt>
        <dd className="font-mono text-[14px] break-all text-ink" data-testid="opds-username">
          {username}
        </dd>
      </dl>
      {revoked && (
        <Notice kind="success" data-testid="opds-key-revoked">
          <Trans>E-reader key revoked.</Trans>
        </Notice>
      )}
      {keys.length === 0 ? (
        <p className="mt-5 text-[15px] text-ink">
          <Trans>You have no e-reader keys.</Trans>
        </p>
      ) : (
        <ul className="mt-5 divide-y divide-line" aria-label={t`Your e-reader keys`}>
          {keys.map((key) => {
            const { name } = key
            const made = formatShortDate(i18n.locale, key.createdAt)
            return (
              <li
                key={key.id}
                data-testid="opds-key"
                data-key={key.id}
                className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-start gap-3 text-[14.5px]">
                  <BookDown className="mt-0.5 size-5 shrink-0 text-subtle" aria-hidden />
                  <div className="min-w-0">
                    <p className="font-medium break-words text-ink">{key.name}</p>
                    <p className="text-muted">{t(keyDates(key, i18n.locale))}</p>
                    {!key.sync && (
                      <p className="text-muted" data-testid="opds-key-opds-only" data-key={key.id}>
                        <Trans>OPDS only: make a new key for progress sync</Trans>
                      </p>
                    )}
                  </div>
                </div>
                <form method="post" action="/account" className="shrink-0">
                  <input type="hidden" name="intent" value="opds-key-revoke" />
                  <input type="hidden" name="key" value={key.id} />
                  <Button
                    variant="secondary"
                    data-testid="opds-key-revoke"
                    data-key={key.id}
                    aria-label={t`Revoke ${name}, made ${made}`}
                  >
                    <Trans>Revoke</Trans>
                  </Button>
                </form>
              </li>
            )
          })}
        </ul>
      )}
      <p className={`${mutedText} mt-5`}>
        <Trans>
          A key ends when you revoke it, after 180 days unused, or when you change your password or sign out everywhere.
        </Trans>
      </p>
      <div className="mt-6 border-t border-line pt-6">
        {keys.length >= MAX_OPDS_KEYS ? (
          <p className={mutedText} data-testid="opds-key-quota">
            {t(QUOTA_MESSAGE)}
          </p>
        ) : (
          <NewOpdsKey username={username} confirmation={confirmation} onMade={() => void router.invalidate()} />
        )}
      </div>
      <KoreaderSync url={syncUrl} />
    </Section>
  )
}

/** How to set KOReader's progress sync up with Folio as its server, the username and an e-reader key. */
function KoreaderSync({ url }: { url: string }) {
  const { t } = useLingui()
  return (
    <div className="mt-6 border-t border-line pt-6" data-testid="koreader-sync">
      <h3 className="text-[15px] font-semibold text-ink">{t`KOReader progress sync`}</h3>
      <p className={`${mutedText} mt-2`}>
        <Trans>
          KOReader can keep your place in a book in step with Folio. In KOReader, open Progress sync, then Custom sync
          server, and give it this server address. Sign in with your username, and an e-reader key as the password.
          Document matching method: Binary is the one to choose; Filename works too.
        </Trans>
      </p>
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-8 gap-y-3 text-[15px]">
        <dt className="text-muted">
          <Trans>Server</Trans>
        </dt>
        <dd className="font-mono text-[14px] break-all text-ink" data-testid="koreader-server">
          {url}
        </dd>
      </dl>
      <p className={`${mutedText} mt-4`}>
        <Trans>
          KOReader finds a book by its file, so it syncs books you imported from the same EPUB or PDF file it opens.
        </Trans>
      </p>
    </div>
  )
}

const field = (form: FormData, name: string) => {
  const value = form.get(name)
  return typeof value === 'string' ? value : ''
}

/** Makes a key: a name and the current password, or a single sign-on confirmation for an account with none. */
function NewOpdsKey({
  username,
  confirmation,
  onMade,
}: {
  username: string
  confirmation: Confirmation | null
  onMade: () => void
}) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [key, setKey] = useState<string | null>(null)
  /** A confirmation covers one change: once used, or lapsed, the reader confirms again. */
  const [confirmUsed, setConfirmUsed] = useState(false)

  async function make(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setProblem(null)
    let made: ChangeResult<string, Problem> | null
    try {
      const response = await post('/account/opds-keys/new', {
        name: field(form, 'name'),
        password: field(form, 'current'),
      })
      made = await readChange(response, (answer) => (typeof answer.key === 'string' ? answer.key : undefined), REFUSALS)
    } catch {
      made = null
    }
    setBusy(false)
    if (!made) return setProblem('network')
    if (confirmation && (made.ok || made.problem === 'invalid_credentials')) setConfirmUsed(true)
    if (!made.ok) return setProblem(made.problem)
    setKey(made.value)
    onMade()
  }

  function close() {
    setOpen(false)
    setKey(null)
    setProblem(null)
  }

  if (key)
    return (
      <ShownOnce
        id="opds-key-made"
        testId="opds-key-made"
        label={t`Your new e-reader key`}
        value={key}
        textSize="text-[13px]"
        onDone={close}
      >
        {t(SHOWN_ONCE)}
      </ShownOnce>
    )

  if (confirmation && (!confirmation.confirmed || confirmUsed))
    return (
      <ConfirmFirst
        confirmation={{ ...confirmation, confirmed: false }}
        next="/account#e-readers"
        testId="opds-key-sso-confirm"
      />
    )

  if (!open)
    return (
      <Button type="button" variant="secondary" data-testid="opds-key-new" onClick={() => setOpen(true)}>
        <KeySquare className="size-4" aria-hidden />
        <Trans>Make a key</Trans>
      </Button>
    )

  const wrongPassword = problem === 'invalid_credentials' && !confirmation
  return (
    <form onSubmit={make} className="space-y-5" aria-label={t`Make an e-reader key`}>
      <input type="hidden" name="username" autoComplete="username" value={username} />
      <TextField
        id="field-opds-key-name"
        data-testid="opds-key-name"
        label={t`Name`}
        name="name"
        hint={t`So you know which e-reader uses it.`}
        required
        maxLength={60}
        autoComplete="off"
        defaultValue={t`E-reader`}
        autoFocus
      />
      {wrongPassword && (
        <Notice kind="error" id="opds-key-password-error" data-testid="opds-key-password-error">
          {t(PROBLEM_MESSAGES.invalid_credentials)}
        </Notice>
      )}
      {!confirmation && (
        <TextField
          id="field-opds-key-current"
          data-testid="opds-key-password"
          label={t`Current password`}
          name="current"
          type="password"
          autoComplete="current-password"
          required
          maxLength={1024}
          aria-invalid={wrongPassword || undefined}
          aria-describedby={wrongPassword ? 'opds-key-password-error' : undefined}
        />
      )}
      {problem && !wrongPassword && (
        <Notice kind="error" data-testid="opds-key-error">
          {t(PROBLEM_MESSAGES[problem])}
        </Notice>
      )}
      <div className="flex flex-wrap gap-3">
        <Button data-testid="opds-key-make" disabled={busy} aria-busy={busy || undefined}>
          <Trans>Make key</Trans>
        </Button>
        <Button type="button" variant="secondary" data-testid="opds-key-cancel" onClick={close}>
          <Trans>Cancel</Trans>
        </Button>
      </div>
    </form>
  )
}
