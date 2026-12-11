import '@tanstack/react-start/server-only'
import * as client from 'openid-client'
import type { OidcConfig } from '../config.ts'
import { logError } from '../redact.ts'

/**
 * Folio's OpenID Connect client, through `openid-client` 6, which does discovery, PKCE, state, nonce and the ID
 * token's checks to the spec (https://github.com/panva/openid-client/blob/v6.9.1/docs/README.md).
 */

export type OidcProblem = 'unavailable'

export type OidcClient = { ok: true; configuration: client.Configuration } | { ok: false; problem: OidcProblem }

export interface OidcOptions {
  /** Stands in for the network, as the tests' stub provider does. */
  fetch?: typeof fetch
}

/** How long a discovery is reused before the provider's document is read again. */
const REDISCOVER_MS = 60 * 60_000
/** Seconds each request to the provider may take, discovery and the token exchange alike. */
const TIMEOUT_SECONDS = 10

/** Where the provider sends the reader back. Always this, so it isn't a setting. */
export function redirectUri(appOrigin: string): string {
  return `${appOrigin}/oidc/callback`
}

interface Discovery {
  config: OidcConfig
  fetch: typeof fetch | undefined
  at: number
  configuration: Promise<client.Configuration>
}

/**
 * The provider's configuration, discovered and kept for an hour. Two processes: safe: each process discovers its own
 * copy.
 */
let discovered: Discovery | null = null

/**
 * Hands one of the library's requests to a stand-in `fetch`. Its body type allows a `Uint8Array` over any buffer,
 * which the DOM's `BodyInit` doesn't name, though `fetch` takes one; the library's docs say to expect this.
 */
const stubbed = (fetchFn: typeof fetch, url: string, init: client.CustomFetchOptions) =>
  fetchFn(url, { ...init, body: init.body as BodyInit | null | undefined })

function discover(config: OidcConfig, fetchFn: typeof fetch | undefined): Promise<client.Configuration> {
  const options: client.DiscoveryRequestOptions = {
    timeout: TIMEOUT_SECONDS,
    /** The library checks an ID token's claims, but its signature only with non-repudiation checks on. */
    execute: [client.enableNonRepudiationChecks, ...(config.allowHttp ? [client.allowInsecureRequests] : [])],
    ...(fetchFn
      ? { [client.customFetch]: (url: string, init: client.CustomFetchOptions) => stubbed(fetchFn, url, init) }
      : {}),
  }
  const auth = config.clientSecret === null ? client.None() : client.ClientSecretBasic(config.clientSecret)
  return client.discovery(new URL(config.issuer), config.clientId, undefined, auth, options)
}

/**
 * The provider's configuration, discovered once and reused for an hour. After a failure the next call discovers
 * again. A provider that can't be reached, or answers with a document that doesn't check out, is `unavailable`.
 */
export async function oidcClient(config: OidcConfig, options: OidcOptions = {}): Promise<OidcClient> {
  const now = Date.now()
  const current = discovered
  const reusable =
    current && current.config === config && current.fetch === options.fetch && now - current.at < REDISCOVER_MS
  const discovery = reusable
    ? current
    : { config, fetch: options.fetch, at: now, configuration: discover(config, options.fetch) }
  discovered = discovery
  try {
    return { ok: true, configuration: await discovery.configuration }
  } catch (error) {
    if (discovered === discovery) discovered = null
    logError('oidc discovery', error)
    return { ok: false, problem: 'unavailable' }
  }
}
