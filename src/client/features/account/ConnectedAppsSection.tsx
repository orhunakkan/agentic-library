import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Plug } from 'lucide-react'
import { formatShortDate } from '~/shared/i18n/intl-format'
import { tokenScopeMessage } from './access-token-text'
import { Button, mutedText, Notice, Section } from './ui'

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
              <li
                key={app.id}
                data-testid="connected-app"
                data-key={app.id}
                className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-start gap-3 text-[14.5px]">
                  <Plug className="mt-0.5 size-5 shrink-0 text-subtle" aria-hidden />
                  <div className="min-w-0">
                    <p className="font-medium break-words text-ink">
                      <bdi>{name}</bdi>
                    </p>
                    <p className="break-all text-muted">{host}</p>
                    <p className="text-muted">{t(tokenScopeMessage(app.scope))}</p>
                    <p className="text-muted">{t(appDates(app, i18n.locale))}</p>
                  </div>
                </div>
                <form method="post" action="/account" className="shrink-0">
                  <input type="hidden" name="intent" value="app-disconnect" />
                  <input type="hidden" name="app" value={app.id} />
                  <Button
                    variant="secondary"
                    data-testid="connected-app-remove"
                    data-key={app.id}
                    aria-label={t`Disconnect ${name}, at ${host}`}
                  >
                    <Trans>Disconnect</Trans>
                  </Button>
                </form>
              </li>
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
