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
import { AccountActionRow, mutedText, Notice, Section } from './ui'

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
              <AccountActionRow
                key={token.id}
                icon={KeySquare}
                testId="account-token"
                itemId={token.id}
                action={{
                  intent: 'token-revoke',
                  field: 'token',
                  testId: 'account-token-revoke',
                  ariaLabel: t`Revoke ${name}, created ${created}`,
                  label: <Trans>Revoke</Trans>,
                }}
              >
                <p className="font-medium break-words text-ink" data-testid="account-token-name">
                  {token.name}
                </p>
                <p className="text-muted" data-testid="account-token-scope">
                  {t(tokenScopeMessage(token.scope))}
                </p>
                <p className="text-muted">{t(tokenUseMessage(token, i18n.locale))}</p>
                <p className="text-muted">{t(tokenExpiryMessage(token, i18n.locale))}</p>
              </AccountActionRow>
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
