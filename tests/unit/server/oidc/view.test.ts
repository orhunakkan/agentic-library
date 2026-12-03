import { describe, expect, it } from 'vitest'
import type { OidcConfig } from '~/server/config'
import type { Identity } from '~/server/oidc/store'
import { providerIdentity, sameIssuer, signInSso, ssoView } from '~/server/oidc/view'

const OIDC: OidcConfig = {
  issuer: 'https://id.example.org',
  clientId: 'folio',
  clientSecret: null,
  name: 'Authentik',
  allowHttp: false,
  linkByEmail: false,
  newAccounts: false,
  groupsClaim: 'groups',
  adminGroups: [],
  allowedGroups: [],
}
const identity = (issuer: string, overrides: Partial<Identity> = {}): Identity => ({
  id: '1',
  userId: 1,
  issuer,
  subject: 'sub',
  email: 'ann@id.example.org',
  createdAt: new Date('2026-11-01T10:00:00Z'),
  lastUsedAt: null,
  ...overrides,
})

describe('sameIssuer', () => {
  it('compares issuers as URLs, as discovery does, so a trailing slash on a bare host doesn’t matter', () => {
    expect(sameIssuer('https://id.example.org', 'https://id.example.org/')).toBe(true)
    expect(sameIssuer('https://id.example.org/realms/a', 'https://id.example.org/realms/a/')).toBe(false)
    expect(sameIssuer('https://id.example.org', 'https://other.example.org')).toBe(false)
    expect(sameIssuer('not a url', 'not a url')).toBe(false)
  })
})

describe('providerIdentity', () => {
  it('is the account’s identity from the configured provider, if any', () => {
    const mine = identity('https://id.example.org/')
    expect(providerIdentity(OIDC, [identity('https://old.example.org'), mine])).toBe(mine)
    expect(providerIdentity(OIDC, [identity('https://old.example.org')])).toBeNull()
    expect(providerIdentity(null, [mine])).toBeNull()
  })
})

describe('signInSso', () => {
  it('names the provider when single sign-on is on, and is null when it is off', () => {
    expect(signInSso(OIDC)).toEqual({ name: 'Authentik' })
    expect(signInSso(null)).toBeNull()
  })
})

describe('ssoView', () => {
  it('is null while single sign-on is off', () => {
    expect(ssoView(null, [identity(OIDC.issuer)])).toBeNull()
  })

  it('shows an unlinked account as such', () => {
    expect(ssoView(OIDC, [])).toEqual({ name: 'Authentik', identity: null })
  })

  it('shows the linked identity’s email and dates, and never its subject', () => {
    const used = new Date('2026-11-20T08:00:00Z')
    expect(ssoView(OIDC, [identity(OIDC.issuer, { lastUsedAt: used })])).toEqual({
      name: 'Authentik',
      identity: { email: 'ann@id.example.org', createdAt: '2026-11-01T10:00:00.000Z', lastUsedAt: used.toISOString() },
    })
  })
})
