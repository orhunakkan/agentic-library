import { Trans, useLingui } from '@lingui/react/macro'
import { useRouter } from '@tanstack/react-router'
import { KeySquare } from 'lucide-react'
import { formatShortDate } from '~/shared/i18n/intl-format'
import {
  ACCESS_TOKEN_REVOKED,
  ACCESS_TOKENS_EMPTY,
  ACCESS_TOKENS_INTRO,
  tokenExpiryMessage,
  tokenScopeMessage,
  tokenUseMessage,
} from './access-token-text'
import { NewAccessToken } from './NewAccessToken'
import { Button, mutedText, Notice, Section } from './ui'

export interface AccessTokenItem {
  id: string
  name: string
  createdAt: string
  lastUsedAt: string | null
  expiresAt: string
  scope: 'read' | 'write'
}

export function AccessTokensSection({
  username,
  tokens,
  revoked,
}: {
  username?: string
  tokens: AccessTokenItem[]
  revoked: boolean
}) {
  const { t, i18n } = useLingui()
  const router = useRouter()
  return (
    <Section id="access-tokens" title={t`Access tokens`}>
      <p className={mutedText}>{t(ACCESS_TOKENS_INTRO)}</p>
      {revoked && (
        <Notice kind="success" data-testid="account-token-revoked">
          {t(ACCESS_TOKEN_REVOKED)}
        </Notice>
      )}
      {tokens.length === 0 ? (
        <p className="mt-5 text-[15px] text-ink" data-testid="account-tokens-empty">
          {t(ACCESS_TOKENS_EMPTY)}
        </p>
      ) : (
        <ul className="mt-5 divide-y divide-line" aria-label={t`Your access tokens`}>
          {tokens.map((token) => {
            const { name } = token
            const created = formatShortDate(i18n.locale, token.createdAt)
            return (
              <li
                key={token.id}
                data-testid="account-token"
                data-key={token.id}
                className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-start gap-3 text-[14.5px]">
                  <KeySquare className="mt-0.5 size-5 shrink-0 text-subtle" aria-hidden />
                  <div className="min-w-0">
                    <p className="font-medium break-words text-ink" data-testid="account-token-name">
                      {token.name}
                    </p>
                    <p className="text-muted" data-testid="account-token-scope">
                      {t(tokenScopeMessage(token.scope))}
                    </p>
                    <p className="text-muted">{t(tokenUseMessage(token, i18n.locale))}</p>
                    <p className="text-muted">{t(tokenExpiryMessage(token, i18n.locale))}</p>
                  </div>
                </div>
                <form method="post" action="/account" className="shrink-0">
                  <input type="hidden" name="intent" value="token-revoke" />
                  <input type="hidden" name="token" value={token.id} />
                  <Button
                    variant="secondary"
                    data-testid="account-token-revoke"
                    data-key={token.id}
                    aria-label={t`Revoke ${name}, created ${created}`}
                  >
                    <Trans>Revoke</Trans>
                  </Button>
                </form>
              </li>
            )
          })}
        </ul>
      )}
      <div className="mt-6 border-t border-line pt-6">
        <NewAccessToken username={username} onMade={() => void router.invalidate()} />
      </div>
    </Section>
  )
}
