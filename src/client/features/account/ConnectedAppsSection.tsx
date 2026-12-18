import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Plug } from 'lucide-react'
import { formatShortDate } from '~/shared/i18n/intl-format'
import { tokenScopeMessage } from './access-token-text'
import { AccountActionRow, mutedText, Notice, Section } from './ui'

export interface ConnectedAppItem {
  id: string
  /** What the app calls itself. */
  name: string
  /** The host the app is known by, which is what tells one from another of the same name. */
  host: string
  scope: 'read' | 'write'
  connectedAt: string
  lastUsedAt: string | null
}

/** When an app was connected and last used, as its row says it, the days as a page in `locale` writes them. */
function appDates(app: ConnectedAppItem, locale: string) {
  const connected = formatShortDate(locale, app.connectedAt)
  if (!app.lastUsedAt) return msg`Connected ${connected} · Never used`
  const used = formatShortDate(locale, app.lastUsedAt)
  return msg`Connected ${connected} · Last used ${used}`
}

/**
 * The account page's connected apps: the address to add to Claude, and each app the reader let in to the MCP server by
 * signing in, with a form that disconnects it.
 */
export function ConnectedAppsSection({
  url,
  apps,
  ended,
}: {
  url: string
  apps: ConnectedAppItem[]
  /** Whether one was just disconnected. */
  ended: boolean
}) {
  const { t, i18n } = useLingui()
  return (
    <Section id="connected-apps" title={t`Connected apps`}>
      <p className={mutedText}>
        <Trans>
          Let Claude, or another AI app that signs in, read your library, search it and ask about your books. In Claude,
          add a custom connector with this address, leave everything else empty, and allow it on the page Folio shows.
        </Trans>
      </p>
      <dl className="mt-5 grid grid-cols-[auto_1fr] gap-x-8 gap-y-3 text-[15px]">
        <dt className="text-muted">
          <Trans>Address</Trans>
        </dt>
        <dd className="font-mono text-[14px] break-all text-ink" data-testid="connected-apps-url">
          {url}
        </dd>
      </dl>
      {ended && (
        <Notice kind="success" data-testid="connected-app-removed">
          <Trans>App disconnected.</Trans>
        </Notice>
      )}
      {apps.length === 0 ? (
        <p className="mt-5 text-[15px] text-ink">
          <Trans>You have no connected apps.</Trans>
        </p>
      ) : (
        <ul className="mt-5 divide-y divide-line" aria-label={t`Your connected apps`}>
          {apps.map((app) => {
            const { name, host } = app
            return (
              <AccountActionRow
                key={app.id}
                icon={Plug}
                testId="connected-app"
                itemId={app.id}
                action={{
                  intent: 'app-disconnect',
                  field: 'app',
                  testId: 'connected-app-remove',
                  ariaLabel: t`Disconnect ${name}, at ${host}`,
                  label: <Trans>Disconnect</Trans>,
                }}
              >
                <p className="font-medium break-words text-ink">
                  <bdi>{name}</bdi>
                </p>
                <p className="break-all text-muted">{host}</p>
                <p className="text-muted">{t(tokenScopeMessage(app.scope))}</p>
                <p className="text-muted">{t(appDates(app, i18n.locale))}</p>
              </AccountActionRow>
            )
          })}
        </ul>
      )}
      <p className={`${mutedText} mt-5`}>
        <Trans>
          A connection ends when you disconnect it, after 30 days unused, or when you change your password or sign out
          everywhere.
        </Trans>
      </p>
    </Section>
  )
}
