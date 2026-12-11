import { Trans, useLingui } from '@lingui/react/macro'
import { Mail } from 'lucide-react'
import { Button } from '~/client/features/account/ui'
import type { InviteView } from '~/shared/admin/users'
import { intlLocale } from '~/shared/i18n/intl-locale'
import type { SignupMode } from '~/shared/signup/signup'

export function InvitesList({
  invites,
  signup,
  onInvite,
  onRevoke,
}: {
  invites: readonly InviteView[]
  signup: SignupMode
  onInvite: () => void
  onRevoke: (id: string) => void
}) {
  const { t, i18n } = useLingui()
  /** An invite's last day, as the server counts days: in UTC. */
  const expiry = new Intl.DateTimeFormat(intlLocale(i18n.locale), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
  return (
    <section id="invites" aria-labelledby="invites-title" className="mt-12">
      <h2 id="invites-title" className="font-display text-[22px] font-bold tracking-[-0.02em] text-ink">
        {t`Invites`}
      </h2>
      {signup === 'off' ? (
        <p className="mt-3 text-[15px] leading-relaxed text-muted" data-testid="invite-off">
          <Trans>Sign-up is turned off on this server, so invites can’t be made.</Trans>
        </p>
      ) : (
        <>
          <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <p className="max-w-[46ch] text-[15px] leading-relaxed text-muted">
              <Trans>An invite link lets one person create a member account. It works once, for 7 days.</Trans>
            </p>
            <Button
              type="button"
              variant="secondary"
              data-testid="invite-open"
              onClick={onInvite}
              className="shrink-0 self-start"
            >
              <Mail className="size-4" aria-hidden />
              {t`Invite someone`}
            </Button>
          </div>
          {invites.length === 0 ? (
            <p className="mt-5 text-[15px] text-muted" data-testid="invite-empty">
              <Trans>No open invites.</Trans>
            </p>
          ) : (
            <ul
              aria-label={t`Open invites`}
              className="mt-5 divide-y divide-line rounded-[22px] border border-line bg-surface"
            >
              {invites.map((invite) => {
                const note = invite.note ?? t`No note`
                const by = invite.by
                const expires = <time dateTime={invite.expiresAt}>{expiry.format(new Date(invite.expiresAt))}</time>
                return (
                  <li
                    key={invite.id}
                    data-testid="invite"
                    data-key={invite.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
                  >
                    <div className="min-w-0">
                      <p className="font-medium break-words text-ink">{note}</p>
                      <p className="mt-1 text-[14px] text-muted">
                        {by ? (
                          <Trans>
                            Made by <strong className="font-semibold text-ink">{by}</strong> · Expires {expires}
                          </Trans>
                        ) : (
                          <Trans>Made by a deleted account · Expires {expires}</Trans>
                        )}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="danger"
                      data-testid="invite-revoke"
                      data-key={invite.id}
                      className="h-11"
                      onClick={() => onRevoke(invite.id)}
                      aria-label={t`Revoke the invite: ${note}`}
                    >
                      {t`Revoke`}
                    </Button>
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
