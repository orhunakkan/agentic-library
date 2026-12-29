import '@tanstack/react-start/server-only'
import { isObject, isString } from '../../shared/lib/json-shape.ts'
import { guardedFetch } from '../ai-endpoint/guarded-fetch.ts'
import { getConfig } from '../config.ts'
import { readCapped } from '../json-body.ts'
import { answerCache, folioUserAgent } from '../outbound.ts'
import { publicResolve, systemResolve } from '../outbound-address.ts'
import { logError } from '../redact.ts'

/**
 * The document an app describes itself with, in place of registering (OAuth Client ID Metadata Documents): JSON at the
 * https address that is its `client_id`. Any app may have one, so nothing in it says who the app is but that address.
 */

const MAX_DOCUMENT_BYTES = 5 * 1024
const TIMEOUT_MS = 5_000
/** The longest client id kept (`connected_apps.client_id`). */
const MAX_CLIENT_ID = 500
const MAX_NAME = 100
const MAX_REDIRECTS = 20
/** The hosts an app on the reader's own computer is sent back to. `[::1]` isn't one: a page's policy can't name it. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1'])

export interface OauthClient {
  clientId: string
  name: string
  redirectUris: string[]
}

/**
 * Good documents by client id, so a reader's Allow reads the one their page did.
 * Two processes: a cache alone, which each may fill for itself.
 */
const clients = answerCache(5 * 60_000, 100)

export const forgetClients = () => clients.clear()

/** Whether an address is http on this computer, where an app listens on whatever port is free. */
export const isLoopback = (url: URL): boolean => url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)

const hasCredentials = (url: URL) => url.username !== '' || url.password !== ''

/** Anything but printable text without spaces: an address with one isn't the address it would be read as. */
const UNPRINTABLE = /[^\x21-\x7e]/
const DOT_SEGMENT = /\/(?:\.|%2e){1,2}(?:[/?]|$)/i

/** Runtime `NODE_ENV` check without the literal `process.env.NODE_ENV` expression that Vite inlines at build time. */
function isRuntimeProduction(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production'
}

/** Whether `url` is a plain-http loopback test host allowed outside production via `ARTICLE_TEST_HOSTS`. */
function isAllowedTestHost(url: URL, testHosts: readonly string[], production: boolean): boolean {
  return !production && !isRuntimeProduction() && isLoopback(url) && testHosts.includes(url.host.toLowerCase())
}

/** Whether `clientId` can name a document: an https address with a path (or a configured localhost test host). */
function namesDocument(clientId: string, testHosts: readonly string[], production: boolean): boolean {
  if (clientId.length > MAX_CLIENT_ID || UNPRINTABLE.test(clientId) || clientId.includes('#')) return false
  if (DOT_SEGMENT.test(clientId)) return false
  const url = URL.parse(clientId)
  return (
    url !== null &&
    (url.protocol === 'https:' || isAllowedTestHost(url, testHosts, production)) &&
    url.pathname !== '/' &&
    !hasCredentials(url)
  )
}

/** Whether an app may be sent back to `address`: https, or http on the reader's own computer. */
function isRedirectUri(address: unknown): address is string {
  if (!isString(address) || UNPRINTABLE.test(address) || address.includes('#')) return false
  const url = URL.parse(address)
  return url !== null && (url.protocol === 'https:' || isLoopback(url)) && !hasCredentials(url)
}

/** Characters that show nothing, or turn the text around them: controls, formats, and fillers such as U+3164. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]/gu
/** More marks on one letter than any script writes, which would run over the lines around it. */
const STACKED = /(\p{M}{3})\p{M}+/gu

/** The name an app gives itself, as the page can show it: at most `MAX_NAME` characters, and empty when none is left. */
const shownName = (name: string): string =>
  [...name.replace(/\s+/g, ' ').replace(UNSEEN, '').normalize('NFC').replace(STACKED, '$1').trim()]
    .slice(0, MAX_NAME)
    .join('')
    .trim()

/** Reads a document fetched from `clientId`, or null when it isn't that app's or Folio can't take the app. */
function readDocument(clientId: string, document: unknown): OauthClient | null {
  if (!isObject(document) || document.client_id !== clientId) return null
  const { client_name: name, redirect_uris: redirectUris, token_endpoint_auth_method: method = 'none' } = document
  /** Folio has nothing to check an app's secret or key with, so an app that means to prove itself is refused. */
  if (method !== 'none' || 'client_secret' in document) return null
  const shown = isString(name) ? shownName(name) : ''
  if (!shown || !Array.isArray(redirectUris)) return null
  if (redirectUris.length < 1 || redirectUris.length > MAX_REDIRECTS || !redirectUris.every(isRedirectUri)) return null
  return { clientId, name: shown, redirectUris }
}

/** JSON by its type too, so a file someone put on a site that serves files as text can't speak for the site. */
const IS_JSON = /^application\/(?:[\w.-]+\+)?json\s*(?:;|$)/i

/** The fetch documents are read with: public https addresses alone, or a configured localhost test host. */
const documentFetch = (allowTestHost: boolean): typeof fetch =>
  guardedFetch({
    allowPrivate: allowTestHost,
    ownHosts: [new URL(getConfig().appOrigin).host],
    what: 'an app’s document',
    resolve: allowTestHost ? systemResolve : publicResolve,
  })

/** The app `clientId` names, or null when it names none Folio can take. `fetch` stands in for the web in tests. */
export async function readClient(
  clientId: string,
  options: { fetch?: typeof fetch } = {},
): Promise<OauthClient | null> {
  const { articleTestHosts: testHosts, production } = getConfig()
  if (!namesDocument(clientId, testHosts, production)) return null
  const kept = clients.get(clientId)
  if (kept) return kept.value as OauthClient
  const parsed = URL.parse(clientId)
  const allowTestHost = parsed !== null && isAllowedTestHost(parsed, testHosts, production)
  try {
    const response = await (options.fetch ?? documentFetch(allowTestHost))(clientId, {
      headers: { accept: 'application/json', 'user-agent': folioUserAgent() },
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const isDocument = response.status === 200 && IS_JSON.test(response.headers.get('content-type') ?? '')
    const bytes = isDocument ? await readCapped(response, MAX_DOCUMENT_BYTES) : null
    if (!bytes) throw new Error(`an app’s document answered ${response.status}, wasn’t JSON, or was too large`)
    const client = readDocument(clientId, JSON.parse(bytes.toString('utf8')))
    if (client) clients.set(clientId, client)
    return client
  } catch (error) {
    logError('oauth client document', error)
    return null
  }
}

/**
 * Whether an app may be sent back to `requested`: one of the addresses its document lists, exactly, but for the port of
 * one on the reader's own computer, which the app picks as it starts.
 */
export function matchRedirect(redirectUris: readonly string[], requested: string): boolean {
  if (redirectUris.includes(requested)) return true
  if (!isRedirectUri(requested)) return false
  const portless = (address: string) => {
    const url = new URL(address)
    url.port = ''
    return url.href
  }
  return (
    isLoopback(new URL(requested)) &&
    redirectUris.some((listed) => isLoopback(new URL(listed)) && portless(listed) === portless(requested))
  )
}
