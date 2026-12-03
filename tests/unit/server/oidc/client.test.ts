import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OidcConfig } from '~/server/config'
import { oidcClient, redirectUri } from '~/server/oidc/client'

const ISSUER = 'https://idp.unit'
const CONFIG: OidcConfig = {
  issuer: ISSUER,
  clientId: 'folio',
  clientSecret: null,
  name: 'Unit',
  allowHttp: false,
  linkByEmail: false,
  newAccounts: false,
  groupsClaim: 'groups',
  adminGroups: [],
  allowedGroups: [],
}

/** Discovery for `issuer`, the one document `oidcClient` asks for. */
const metadata = (issuer: string) => ({
  issuer,
  authorization_endpoint: `${issuer}/authorize`,
  token_endpoint: `${issuer}/token`,
  jwks_uri: `${issuer}/jwks`,
  response_types_supported: ['code'],
  subject_types_supported: ['public'],
  id_token_signing_alg_values_supported: ['ES256'],
})

function provider(
  answer: (url: string) => Response | Promise<Response> = (url) => Response.json(metadata(new URL(url).origin)),
) {
  const calls: string[] = []
  const fetchFn = (async (url: RequestInfo | URL) => {
    calls.push(String(url))
    return answer(String(url))
  }) as typeof fetch
  return { calls, fetchFn }
}

/** A config object of its own, so no earlier test's cached discovery is reused. */
const fresh = (overrides: Partial<OidcConfig> = {}): OidcConfig => ({ ...CONFIG, ...overrides })

afterEach(() => {
  vi.useRealTimers()
})

describe('redirectUri', () => {
  it('is the callback route on the app’s own origin', () => {
    expect(redirectUri('https://folio.example')).toBe('https://folio.example/oidc/callback')
  })
})

describe('oidcClient', () => {
  it('discovers the provider from its issuer’s well-known document', async () => {
    const { calls, fetchFn } = provider()
    const client = await oidcClient(fresh(), { fetch: fetchFn })
    if (!client.ok) throw new Error('expected a client')
    expect(calls).toEqual([`${ISSUER}/.well-known/openid-configuration`])
    expect(client.configuration.serverMetadata().token_endpoint).toBe(`${ISSUER}/token`)
    expect(client.configuration.clientMetadata().client_id).toBe('folio')
  })

  it('discovers once and reuses it, until an hour has passed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const config = fresh()
    const { calls, fetchFn } = provider()
    await oidcClient(config, { fetch: fetchFn })
    await oidcClient(config, { fetch: fetchFn })
    expect(calls).toHaveLength(1)
    vi.advanceTimersByTime(59 * 60_000)
    await oidcClient(config, { fetch: fetchFn })
    expect(calls).toHaveLength(1)
    vi.advanceTimersByTime(2 * 60_000)
    expect((await oidcClient(config, { fetch: fetchFn })).ok).toBe(true)
    expect(calls).toHaveLength(2)
  })

  it('shares one discovery between callers that ask at once', async () => {
    const config = fresh()
    const { calls, fetchFn } = provider()
    const [first, second] = await Promise.all([
      oidcClient(config, { fetch: fetchFn }),
      oidcClient(config, { fetch: fetchFn }),
    ])
    expect(first.ok && second.ok).toBe(true)
    expect(calls).toHaveLength(1)
  })

  it('is unavailable, without throwing, when the provider can’t be reached, and tries again next time', async () => {
    const config = fresh()
    let down = true
    const { calls, fetchFn } = provider((url) => {
      if (down) throw new TypeError('fetch failed')
      return Response.json(metadata(new URL(url).origin))
    })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await oidcClient(config, { fetch: fetchFn })).toEqual({ ok: false, problem: 'unavailable' })
    expect(errors).toHaveBeenCalled()
    down = false
    expect((await oidcClient(config, { fetch: fetchFn })).ok).toBe(true)
    expect(calls).toHaveLength(2)
  })

  it('is unavailable when the document names another issuer, or isn’t JSON', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const other = provider(() => Response.json(metadata('https://elsewhere.unit')))
    expect(await oidcClient(fresh(), { fetch: other.fetchFn })).toEqual({ ok: false, problem: 'unavailable' })
    const broken = provider(() => new Response('<html>', { status: 502 }))
    expect(await oidcClient(fresh(), { fetch: broken.fetchFn })).toEqual({ ok: false, problem: 'unavailable' })
  })

  it('discovers again when asked with another fetch, so a test’s stub is never reused', async () => {
    const config = fresh()
    const first = provider()
    const second = provider()
    await oidcClient(config, { fetch: first.fetchFn })
    await oidcClient(config, { fetch: second.fetchFn })
    expect([first.calls.length, second.calls.length]).toEqual([1, 1])
  })

  it('allows plain http only when the settings allow it, for a local provider', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const local = 'http://localhost:8080/realms/folio'
    const { fetchFn } = provider(() => Response.json(metadata(local)))
    expect((await oidcClient(fresh({ issuer: local, allowHttp: true }), { fetch: fetchFn })).ok).toBe(true)
    expect(await oidcClient(fresh({ issuer: local, allowHttp: false }), { fetch: fetchFn })).toEqual({
      ok: false,
      problem: 'unavailable',
    })
  })
})
