import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { ShieldCheck } from 'lucide-react'
import { DateTime } from '~/client/features/account/ui'
import { cn } from '~/client/lib/cn'
import { type AdminUserView, type EmailStatus, type RowAction, rowActions } from '~/shared/admin/users'
import { formatCount } from '~/shared/i18n/intl-format'
import { can } from '~/shared/permissions'
import { ROLE_NAMES } from './role-names'
import { UserActionsMenu } from './UserActionsMenu'

interface ListProps {
  users: readonly AdminUserView[]
  busy: ReadonlySet<string>
  /** Offers each row's changes; left out for a viewer who may change no account, whose rows have no menu. */
  onChoose?: (username: string, action: RowAction) => void
}

const EMAIL_TEXT: Record<EmailStatus, MessageDescriptor> = {
  confirmed: msg`Confirmed`,
  bounced: msg`Bounced`,
  none: msg`None`,
}
const EMAIL_CARD_TEXT: Record<EmailStatus, MessageDescriptor> = {
  confirmed: msg`Email confirmed`,
  bounced: msg`Email bounced`,
  none: msg`No email`,
}

function Role({ user }: { user: AdminUserView }) {
  const { t } = useLingui()
  if (!can(user.role, 'users.manage')) return <>{t(ROLE_NAMES[user.role])}</>
  return (
    <span className="inline-flex items-center gap-1.5">
      <ShieldCheck className="size-4 text-accent" aria-hidden />
      {t(ROLE_NAMES[user.role])}
    </span>
  )
}

const STATUS_TONE: Record<AdminUserView['status'], string> = {
  active: 'bg-hue-lime/15 text-hue-lime-ink',
  locked: 'bg-hue-amber/15 text-hue-amber-ink',
  disabled: 'bg-panel text-muted',
}

function Status({ user }: { user: AdminUserView }) {
  const { t } = useLingui()
  const until = <DateTime iso={user.lockedUntil ?? ''} timeOnly />
  return (
    <span
      data-testid="user-status"
      className={cn(
        'inline-flex rounded-full px-2.5 py-0.5 text-[13px] font-semibold whitespace-nowrap',
        STATUS_TONE[user.status],
      )}
    >
      {user.status === 'active' && t`Active`}
      {user.status === 'disabled' && t({ message: 'Disabled', context: 'one account’s state' })}
      {user.status === 'locked' && <Trans>Locked until&nbsp;{until}</Trans>}
    </span>
  )
}

function You() {
  const { t } = useLingui()
  return (
    <span className="ml-2 rounded-[4px] bg-accent-soft px-1.5 py-0.5 text-[11px] font-bold tracking-[0.08em] text-accent uppercase">
      {t`You`}
    </span>
  )
}

const COLUMNS = [msg`Role`, msg`Status`, msg`Last active`, msg`Sessions`, msg`API key`, msg`Email`] as const

/** How many sessions an account has open, as its card says it, its count written for `locale`. */
function sessionsText(sessions: number, locale: string): MessageDescriptor {
  const count = formatCount(locale, sessions)
  return msg`${plural(sessions, { 0: 'No sessions', one: `${count} session`, other: `${count} sessions` })}`
}

/** When the account was last active, as its card says it. */
function LastActive({ iso }: { iso: string | null }) {
  const when = iso ? <DateTime iso={iso} /> : '—'
  return <Trans>Last active {when}</Trans>
}

function Actions({ user, busy, onChoose }: { user: AdminUserView } & Omit<ListProps, 'users'>) {
  if (user.you || !onChoose) return null
  return (
    <UserActionsMenu
      username={user.username}
      actions={rowActions(user)}
      busy={busy.has(user.username)}
      onChoose={(action) => onChoose(user.username, action)}
    />
  )
}

function UsersTable({ users, busy, onChoose }: ListProps) {
  const { t } = useLingui()
  return (
    <div className="relative hidden overflow-x-auto rounded-[22px] border border-line bg-surface md:block">
      <table className="w-full min-w-[800px] text-left text-[14.5px]">
        <thead className="border-b border-line text-[13px] text-muted">
          <tr>
            <th scope="col" className="px-5 py-3 font-semibold">
              {t`User`}
            </th>
            {COLUMNS.map((column) => (
              <th key={column.id} scope="col" className="px-3 py-3 font-semibold">
                {t(column)}
              </th>
            ))}
            {onChoose && (
              <th scope="col" className="px-3 py-3">
                <span className="sr-only">{t`Actions`}</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {users.map((user) => (
            <tr
              key={user.username}
              id={`user-${user.username}`}
              data-testid="user"
              data-key={user.username}
              className="scroll-mt-[calc(var(--site-nav-h)+24px)] target:bg-accent-soft"
            >
              <th scope="row" className="px-5 py-2.5 font-medium whitespace-nowrap text-ink">
                {user.username}
                {user.you && <You />}
              </th>
              <td className="px-3 py-2.5 text-ink">
                <Role user={user} />
              </td>
              <td className="px-3 py-2.5">
                <Status user={user} />
              </td>
              <td className="px-3 py-2.5 whitespace-nowrap text-muted">
                {user.lastActiveAt ? <DateTime iso={user.lastActiveAt} /> : '—'}
              </td>
              <td className="px-3 py-2.5 text-muted">{user.sessions}</td>
              <td className="px-3 py-2.5 text-muted">{user.hasKey ? t`Saved` : '—'}</td>
              <td
                className={cn(
                  'px-3 py-2.5',
                  user.email === 'bounced' ? 'text-red-700 dark:text-red-300' : 'text-muted',
                )}
              >
                {t(EMAIL_TEXT[user.email])}
              </td>
              {onChoose && (
                <td className="px-3 py-1 text-right">
                  <Actions user={user} busy={busy} onChoose={onChoose} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function UsersCards({ users, busy, onChoose }: ListProps) {
  const { t, i18n } = useLingui()
  return (
    <ul className="space-y-3 md:hidden">
      {users.map((user) => (
        <li
          key={user.username}
          data-testid="user"
          data-key={user.username}
          className="rounded-[22px] border border-line bg-surface p-4"
        >
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium break-words text-ink">
                {user.username}
                {user.you && <You />}
              </p>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[14px] text-muted">
                <Role user={user} />
                <span aria-hidden>·</span>
                <Status user={user} />
                <span aria-hidden>·</span>
                <span>{t(sessionsText(user.sessions, i18n.locale))}</span>
                <span aria-hidden>·</span>
                <span>{user.hasKey ? t`Key saved` : t`No key`}</span>
                <span aria-hidden>·</span>
                <span>{t(EMAIL_CARD_TEXT[user.email])}</span>
              </p>
              <p className="mt-1 text-[14px] text-muted">
                <LastActive iso={user.lastActiveAt} />
              </p>
            </div>
            <Actions user={user} busy={busy} onChoose={onChoose} />
          </div>
        </li>
      ))}
    </ul>
  )
}

export function UsersList(props: ListProps) {
  return (
    <>
      <UsersTable {...props} />
      <UsersCards {...props} />
    </>
  )
}
