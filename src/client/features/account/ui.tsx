import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Link, useRouteContext } from '@tanstack/react-router'
import { CircleAlert, CircleCheck, type LucideIcon, TriangleAlert } from 'lucide-react'
import { type ComponentProps, type FormEvent, type InputHTMLAttributes, type ReactNode, useState } from 'react'
import { PageFrame } from '~/client/components/PageFrame'
import { cn } from '~/client/lib/cn'
import type { ChangeResult } from '~/client/lib/post'
import { formatDate } from '~/shared/i18n/intl-format'
import { can } from '~/shared/permissions'

export function AccountPage({
  eyebrow,
  title,
  titleTestId,
  lead,
  nav = false,
  children,
}: {
  eyebrow: string
  title: string
  titleTestId: string
  lead?: ReactNode
  nav?: boolean
  children: ReactNode
}) {
  return (
    <PageFrame eyebrow={eyebrow} title={title} titleTestId={titleTestId} lead={lead}>
      {nav && <AccountNav />}
      {children}
    </PageFrame>
  )
}

const ACCOUNT_TABS = [
  { to: '/account', label: msg`Account`, exact: true, key: 'account' },
  { to: '/account/books', label: msg`My books`, exact: false, key: 'books' },
  { to: '/account/highlights', label: msg`Highlights`, exact: false, key: 'highlights' },
  { to: '/account/organise', label: msg`Organise`, exact: false, key: 'organise' },
  { to: '/account/flashcards', label: msg`Flashcards`, exact: false, key: 'flashcards' },
  { to: '/account/vocabulary', label: msg`Words`, exact: false, key: 'vocabulary' },
  { to: '/account/pronunciation', label: msg`Pronunciation`, exact: false, key: 'pronunciation' },
  { to: '/account/prompts', label: msg`Prompts`, exact: false, key: 'prompts' },
  { to: '/account/api-keys', label: msg`API keys`, exact: false, key: 'api-keys' },
  { to: '/account/webhooks', label: msg`Webhooks`, exact: false, key: 'webhooks' },
] as const
const USERS_TAB = { to: '/account/users', label: msg`Users`, exact: false, key: 'users' } as const
const ACTIVITY_TAB = { to: '/account/activity', label: msg`Activity`, exact: false, key: 'activity' } as const
const SYSTEM_TAB = { to: '/account/system', label: msg`System`, exact: false, key: 'system' } as const

function AccountNav() {
  const { t } = useLingui()
  const { viewer } = useRouteContext({ from: '__root__' })
  const tabs = [
    ...ACCOUNT_TABS,
    ...(viewer && can(viewer.role, 'users.view') ? [USERS_TAB] : []),
    ...(viewer && can(viewer.role, 'activity.view') ? [ACTIVITY_TAB] : []),
    ...(viewer && can(viewer.role, 'system.view') ? [SYSTEM_TAB] : []),
  ]
  const tabClass =
    'inline-flex h-11 items-center rounded-full px-4 text-[14px] font-semibold text-muted transition hover:bg-panel/60 hover:text-ink'
  return (
    <nav aria-label={t`Account`} className="mt-6 flex flex-wrap gap-1 border-b border-line pb-3">
      {tabs.map((accountTab) => (
        <Link
          key={accountTab.to}
          to={accountTab.to}
          activeOptions={{ exact: accountTab.exact }}
          className={tabClass}
          activeProps={{ className: 'bg-panel text-ink', 'aria-current': 'page' }}
          data-testid="account-tab"
          data-key={accountTab.key}
        >
          {t(accountTab.label)}
        </Link>
      ))}
    </nav>
  )
}

export function Section({
  id,
  title,
  titleTestId,
  children,
  'data-testid': testId,
}: {
  id: string
  title: string
  titleTestId?: string
  children: ReactNode
  'data-testid'?: string
}) {
  return (
    <section
      data-testid={testId}
      id={id}
      aria-labelledby={`${id}-title`}
      className="mt-10 scroll-mt-[calc(var(--site-nav-h)+24px)]"
    >
      <h2
        id={`${id}-title`}
        className="font-display text-[22px] font-bold tracking-[-0.02em] text-ink"
        data-testid={titleTestId}
      >
        {title}
      </h2>
      <div className="mt-4 rounded-[22px] border border-line bg-surface p-5 md:p-6">{children}</div>
    </section>
  )
}

/** The classes of a section's explanatory paragraph: muted text, no wider than 60 characters. */
export const mutedText = 'max-w-[60ch] text-[15px] leading-relaxed text-muted'

const NOTICE_ICONS = { error: CircleAlert, warning: TriangleAlert, success: CircleCheck }

export function Notice({
  kind,
  id,
  children,
  'data-testid': testId,
}: {
  kind: 'error' | 'success' | 'warning'
  id?: string
  children: ReactNode
  'data-testid': string
}) {
  const Icon = NOTICE_ICONS[kind]
  return (
    <p
      id={id}
      role={kind === 'error' ? 'alert' : 'status'}
      data-testid={testId}
      className={cn(
        'mt-6 flex items-start gap-2.5 rounded-xl border px-4 py-3 text-[14.5px] leading-relaxed',
        kind === 'error' &&
          'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200',
        kind === 'warning' && 'border-hue-amber/40 bg-hue-amber/15 text-hue-amber-ink',
        kind === 'success' && 'border-hue-lime/30 bg-hue-lime/15 text-hue-lime-ink',
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  )
}

export function TextField({
  id: inputId,
  label,
  hint,
  className,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & { label: string; name: string; hint?: string; 'data-testid'?: string }) {
  const id = inputId ?? `field-${input.name}`
  const hintId = hint ? `${id}-hint` : undefined
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-[14px] font-medium text-ink">
        {label}
      </label>
      {hint && (
        <p id={hintId} className="mt-1 text-[13px] text-muted">
          {hint}
        </p>
      )}
      <input
        id={id}
        className="mt-2 h-12 w-full rounded-xl border border-line bg-page px-4 text-[16px] text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15 aria-[invalid=true]:border-red-500"
        {...input}
        aria-describedby={[hintId, input['aria-describedby']].filter(Boolean).join(' ') || undefined}
        data-testid={input['data-testid'] ?? input.name}
      />
    </div>
  )
}

/** The current password field that confirms a sensitive account change, optionally preceded by a hidden username input. */
export function CurrentPasswordField({
  id,
  name = 'current',
  testId,
  username,
  invalid,
  describedBy,
  autoFocus,
  ...rest
}: {
  id?: string
  name?: string
  testId?: string
  username?: string
  invalid?: boolean
  describedBy?: string
  autoFocus?: boolean
  maxLength?: number
}) {
  const { t } = useLingui()
  const maxLength = 'maxLength' in rest ? rest.maxLength : 1024
  return (
    <>
      {username !== undefined && <input type="hidden" name="username" autoComplete="username" value={username} />}
      <TextField
        id={id}
        data-testid={testId}
        label={t`Current password`}
        name={name}
        type="password"
        autoComplete="current-password"
        required
        maxLength={maxLength}
        autoFocus={autoFocus}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
      />
    </>
  )
}

export function Button({
  variant = 'primary',
  className,
  ...button
}: ComponentProps<'button'> & {
  variant?: 'primary' | 'secondary' | 'danger'
  'data-testid': string
}) {
  return (
    <button
      type="submit"
      className={cn(
        'inline-flex h-12 items-center justify-center gap-2 rounded-xl px-5 text-[15px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-50',
        variant === 'primary' && 'bg-accent-fill text-on-accent hover:brightness-105',
        variant === 'secondary' && 'border border-line bg-surface text-ink hover:border-accent-line hover:bg-panel',
        variant === 'danger' &&
          'border border-red-300 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/40',
        className,
      )}
      {...button}
    />
  )
}

export interface AccountRowAction {
  intent: string
  field: string
  testId: string
  ariaLabel: string
  label: ReactNode
}

/** One row in an account section's list of revocable items, paired with its `/account` POST form. */
export function AccountActionRow({
  icon: Icon,
  testId,
  itemId,
  action,
  children,
}: {
  icon: LucideIcon
  testId: string
  itemId: string
  action: AccountRowAction
  children: ReactNode
}) {
  return (
    <li
      data-testid={testId}
      data-key={itemId}
      className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 items-start gap-3 text-[14.5px]">
        <Icon className="mt-0.5 size-5 shrink-0 text-subtle" aria-hidden />
        <div className="min-w-0">{children}</div>
      </div>
      <form method="post" action="/account" className="shrink-0">
        <input type="hidden" name="intent" value={action.intent} />
        <input type="hidden" name={action.field} value={itemId} />
        <Button variant="secondary" data-testid={action.testId} data-key={itemId} aria-label={action.ariaLabel}>
          {action.label}
        </Button>
      </form>
    </li>
  )
}

/** A time as `DateTime` writes it for a page in `locale`: "5 Dec 2026, 14:05", or "14:05" alone. */
export function dateTimeText(
  locale: string,
  iso: string,
  { timeOnly = false, timeZone }: { timeOnly?: boolean; timeZone?: string } = {},
): string {
  return formatDate(
    locale,
    iso,
    timeOnly
      ? { hour: '2-digit', minute: '2-digit', timeZone }
      : { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone },
  )
}

/**
 * A time in the page's language. Without `timeZone` it is the zone of whoever renders it, so a page the server renders
 * shows the server's until something renders it again; with one, the server and the browser render the same text.
 */
export function DateTime({ iso, timeOnly = false, timeZone }: { iso: string; timeOnly?: boolean; timeZone?: string }) {
  const { i18n } = useLingui()
  return (
    <time dateTime={iso} suppressHydrationWarning>
      {dateTimeText(i18n.locale, iso, { timeOnly, timeZone })}
    </time>
  )
}

/** A date in the page's language, such as 5 Dec 2026, in the zone of whoever renders it. */
export function LocalDate({ iso }: { iso: string }) {
  const { i18n } = useLingui()
  return (
    <time dateTime={iso} suppressHydrationWarning>
      {formatDate(i18n.locale, iso, { day: 'numeric', month: 'short', year: 'numeric' })}
    </time>
  )
}

const inlineAction =
  'inline-flex min-h-9 items-center rounded-full px-3 text-[13px] font-medium transition disabled:opacity-50'
const inlineDanger = `${inlineAction} text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40`

/** Two-step inline delete state machine: idle, confirming, deleting, or failed. */
export function useInlineDelete(
  onDelete: () => Promise<{ ok: true } | { ok: false; problem: string }>,
  onDeleted: () => void,
) {
  const [confirming, setConfirming] = useState(false)
  const [state, setState] = useState<'idle' | 'deleting' | 'failed'>('idle')

  const remove = async () => {
    setState('deleting')
    const result = await onDelete()
    if (result.ok || result.problem === 'not_found') onDeleted()
    else setState('failed')
  }

  const cancel = () => {
    setConfirming(false)
    setState('idle')
  }

  return { confirming, state, ask: () => setConfirming(true), cancel, remove }
}

/** Inline Delete button that expands in place into a question with Delete and Cancel buttons. */
export function InlineDeleteConfirm({
  itemKey,
  testIdPrefix,
  confirming,
  deleting,
  label,
  question,
  onAsk,
  onConfirm,
  onCancel,
}: {
  itemKey: string
  testIdPrefix: string
  confirming: boolean
  deleting: boolean
  label: ReactNode
  question: ReactNode
  onAsk: () => void
  onConfirm: () => void
  onCancel: () => void
}) {
  if (!confirming) {
    return (
      <button type="button" onClick={onAsk} className={inlineDanger} data-testid={testIdPrefix} data-key={itemKey}>
        {label}
      </button>
    )
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="text-ink">{question}</span>
      <button
        type="button"
        onClick={onConfirm}
        disabled={deleting}
        className={inlineDanger}
        data-testid={`${testIdPrefix}-confirm`}
        data-key={itemKey}
      >
        <Trans>Delete</Trans>
      </button>
      <button
        type="button"
        onClick={onCancel}
        className={`${inlineAction} text-ink hover:bg-panel/60`}
        data-testid={`${testIdPrefix}-cancel`}
        data-key={itemKey}
      >
        <Trans>Cancel</Trans>
      </button>
    </span>
  )
}

/** State machine for a shown-once secret creation form (access tokens, e-reader keys). */
export function useCreateSecret<P extends string>({
  create,
  onMade,
  onResult,
}: {
  create: (form: FormData) => Promise<ChangeResult<string, P>>
  onMade: () => void
  onResult?: (result: ChangeResult<string, P>) => void
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<P | null>(null)
  const [secret, setSecret] = useState<string | null>(null)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setProblem(null)
    const made = await create(form)
    setBusy(false)
    onResult?.(made)
    if (!made.ok) return setProblem(made.problem)
    setSecret(made.value)
    onMade()
  }

  const close = () => {
    setOpen(false)
    setSecret(null)
    setProblem(null)
  }

  return { open, busy, problem, secret, openForm: () => setOpen(true), submit, close }
}
