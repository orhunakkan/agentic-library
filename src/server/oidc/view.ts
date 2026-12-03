import type { OidcConfig } from '../config.ts'
import type { Identity } from './store.ts'

/** Whether two issuers name the same provider, compared as discovery compares them: as URLs. */
export function sameIssuer(a: string, b: string): boolean {
  const left = URL.parse(a)
  return left !== null && left.href === URL.parse(b)?.href
}

/** The account's identity from the configured provider, or null when it has none or single sign-on is off. */
export function providerIdentity(oidc: OidcConfig | null, identities: readonly Identity[]): Identity | null {
  if (!oidc) return null
  return identities.find((i) => sameIssuer(i.issuer, oidc.issuer)) ?? null
}

/** What the sign-in page needs to offer single sign-on: the provider's name, or null when it is off. */
export const signInSso = (oidc: OidcConfig | null): { name: string } | null => oidc && { name: oidc.name }

export interface SsoView {
  name: string
  identity: { email: string | null; createdAt: string; lastUsedAt: string | null } | null
}

/** The account page's Single sign-on section, or null when single sign-on is off. */
export function ssoView(oidc: OidcConfig | null, identities: readonly Identity[]): SsoView | null {
  if (!oidc) return null
  const linked = providerIdentity(oidc, identities)
  return {
    name: oidc.name,
    identity: linked && {
      email: linked.email,
      createdAt: linked.createdAt.toISOString(),
      lastUsedAt: linked.lastUsedAt?.toISOString() ?? null,
    },
  }
}
