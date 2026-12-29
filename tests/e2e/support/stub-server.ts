import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from 'srvx'
import { anthropicStub } from '../../stubs/anthropic-stub.ts'
import { elevenLabsStub } from '../../stubs/elevenlabs-stub.ts'
import { githubStub } from '../../stubs/github-stub.ts'
import { googleBooksStub } from '../../stubs/google-books-stub.ts'
import { gutenbergStub } from '../../stubs/gutenberg-stub.ts'
import { librivoxStub } from '../../stubs/librivox-stub.ts'
import { type OidcStubState, oidcStub, type StubClaims, type StubFault } from '../../stubs/oidc-stub.ts'
import { openLibraryStub } from '../../stubs/open-library-stub.ts'
import { openAiStub } from '../../stubs/openai-stub.ts'
import { readwiseStub } from '../../stubs/readwise-stub.ts'
import { wikimediaStub } from '../../stubs/wikimedia-stub.ts'

const FIXTURES_DIR = fileURLToPath(new URL('../../fixtures', import.meta.url))
const ARTICLES_DIR = join(FIXTURES_DIR, 'articles')
const FEEDS_DIR = join(FIXTURES_DIR, 'feeds')

export const DEFAULT_OIDC_CLIENT_SECRET = 'folio-test-secret'
const OIDC_SCOPE_COOKIE = '__e2e_oidc_scope'

export interface StubServer {
  url: string
  port: number
  close: () => Promise<void>
}

export interface StubServerOptions {
  port?: number
  oidcClientSecret?: string
}

export interface RecordedWebhookDelivery {
  headers: Record<string, string>
  body: string
  receivedAt: number
}

interface QueuedWebhookMode {
  status: number
  retryAfter?: string
  remaining: number
}

const VALID_OIDC_FAULTS: readonly StubFault[] = [
  'error',
  'wrong-nonce',
  'wrong-audience',
  'expired',
  'bad-signature',
  'no-email-in-token',
  'userinfo-down',
]

function isRecord(candidate: unknown): candidate is Record<string, unknown> {
  return typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate)
}

function isStubFault(candidate: unknown): candidate is StubFault {
  return typeof candidate === 'string' && (VALID_OIDC_FAULTS as readonly string[]).includes(candidate)
}

/** Rebuilds `request` with a rewritten pathname while keeping method, headers, query string and body intact. */
async function rewriteRequest(request: Request, pathname: string): Promise<Request> {
  const url = new URL(request.url)
  url.pathname = pathname
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
  const body = hasBody ? await request.arrayBuffer() : undefined
  return new Request(url.toString(), {
    method: request.method,
    headers: request.headers,
    body,
    signal: request.signal,
  })
}

/** Rewrites the `location` header of a redirect response when a stub returns a path under its unprefixed mount. */
function rewriteRedirectLocation(response: Response, rewrite: (location: string) => string): Response {
  const location = response.headers.get('location')
  if (!location) return response
  const next = rewrite(location)
  if (next === location) return response
  const headers = new Headers(response.headers)
  headers.set('location', next)
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

/** Serves a single flat fixture file from `dir`, refusing path separators and traversal segments. */
function serveFixtureFile(dir: string, subPath: string, contentType: string): Response {
  const clean = subPath.replace(/^\/+/, '')
  if (!clean || clean.includes('/') || clean.includes('\\') || clean === '.' || clean === '..')
    return new Response('Not found', { status: 404 })
  const filePath = resolve(dir, basename(clean))
  if (!filePath.startsWith(`${resolve(dir)}/`) || !existsSync(filePath))
    return new Response('Not found', { status: 404 })
  return new Response(readFileSync(filePath), { headers: { 'content-type': contentType } })
}

function readNamedCookie(header: string | null, name: string): string | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const trimmed = part.trim()
    const separator = trimmed.indexOf('=')
    if (separator > 0 && trimmed.slice(0, separator) === name) return trimmed.slice(separator + 1)
  }
  return null
}

function defaultOidcScope(clientSecret: string): OidcStubState {
  return {
    claims: { sub: 'sub-1' },
    userinfo: {},
    fault: null,
    clientSecret,
    requests: [],
  }
}

async function handleWebhookStubEndpoint(
  request: Request,
  pathname: string,
  webhookDeliveries: Map<string, RecordedWebhookDelivery[]>,
  webhookModes: Map<string, QueuedWebhookMode>,
): Promise<Response> {
  const rest = pathname.slice('/__stub/webhooks/'.length)
  const segments = rest.split('/')
  const hookId = segments[0]
  if (!hookId || segments.length > 2 || (segments.length === 2 && segments[1] !== 'mode'))
    return new Response('Not found', { status: 404 })

  if (segments.length === 2) {
    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 })
    const parsed: unknown = await request.json().catch(() => null)
    if (!isRecord(parsed) || typeof parsed.status !== 'number' || !Number.isInteger(parsed.status))
      return Response.json({ error: 'status must be an integer HTTP status code' }, { status: 400 })
    const count = typeof parsed.count === 'number' && Number.isInteger(parsed.count) ? parsed.count : 1
    const retryAfter = typeof parsed.retryAfter === 'string' ? parsed.retryAfter : undefined
    if (count <= 0) webhookModes.delete(hookId)
    else webhookModes.set(hookId, { status: parsed.status, retryAfter, remaining: count })
    return Response.json({ ok: true })
  }

  if (request.method === 'GET') {
    return Response.json(webhookDeliveries.get(hookId) ?? [])
  }

  if (request.method === 'POST') {
    const body = await request.text()
    const headers: Record<string, string> = {}
    request.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value
    })
    const recorded = webhookDeliveries.get(hookId) ?? []
    recorded.push({ headers, body, receivedAt: Date.now() })
    webhookDeliveries.set(hookId, recorded)

    const mode = webhookModes.get(hookId)
    if (mode && mode.remaining > 0) {
      mode.remaining -= 1
      if (mode.remaining <= 0) webhookModes.delete(hookId)
      const responseHeaders = new Headers({ 'content-type': 'application/json' })
      if (mode.retryAfter !== undefined) responseHeaders.set('retry-after', mode.retryAfter)
      return new Response(JSON.stringify({ ok: false, status: mode.status }), {
        status: mode.status,
        headers: responseHeaders,
      })
    }

    return Response.json({ ok: true })
  }

  return new Response('Method not allowed', { status: 405 })
}

async function handleStubEndpoint(
  request: Request,
  pathname: string,
  baseUrl: string,
  defaultSecret: string,
  defaultScope: { current: OidcStubState },
  scopedOidc: Map<string, OidcStubState>,
  webhookDeliveries: Map<string, RecordedWebhookDelivery[]>,
  webhookModes: Map<string, QueuedWebhookMode>,
): Promise<Response> {
  if (pathname.startsWith('/__stub/webhooks/'))
    return handleWebhookStubEndpoint(request, pathname, webhookDeliveries, webhookModes)
  if (pathname === '/__stub/mcp-client.json' && request.method === 'GET') {
    return Response.json({
      client_id: `${baseUrl}/__stub/mcp-client.json`,
      client_name: 'Stub MCP Client',
      redirect_uris: [`${baseUrl}/__stub/mcp-callback`],
      token_endpoint_auth_method: 'none',
    })
  }
  if (pathname === '/__stub/mcp-callback' && request.method === 'GET') {
    return new Response('<!doctype html><title>MCP OAuth Callback</title><p>MCP OAuth callback received.</p>', {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
  }
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  if (pathname === '/__stub/oidc/reset') {
    scopedOidc.clear()
    defaultScope.current = defaultOidcScope(defaultSecret)
    return new Response(null, { status: 204 })
  }
  if (pathname === '/__stub/oidc/claims') {
    const parsed: unknown = await request.json().catch(() => null)
    if (!isRecord(parsed)) return Response.json({ error: 'body must be a JSON object' }, { status: 400 })
    const rawClaims = isRecord(parsed.claims) ? parsed.claims : parsed
    if (typeof rawClaims.sub !== 'string' || !rawClaims.sub)
      return Response.json({ error: 'claims.sub must be a non-empty string' }, { status: 400 })
    const claims: StubClaims = {
      sub: rawClaims.sub,
      ...(rawClaims.email !== undefined ? { email: rawClaims.email } : {}),
      ...(rawClaims.email_verified !== undefined ? { email_verified: rawClaims.email_verified } : {}),
      ...(rawClaims.preferred_username !== undefined ? { preferred_username: rawClaims.preferred_username } : {}),
      ...(rawClaims.name !== undefined ? { name: rawClaims.name } : {}),
      ...(rawClaims.groups !== undefined ? { groups: rawClaims.groups } : {}),
      ...(typeof rawClaims.auth_time === 'number' ? { auth_time: rawClaims.auth_time } : {}),
    }
    const userinfo = isRecord(parsed.userinfo) ? { ...parsed.userinfo } : {}
    const fault = parsed.fault === null || isStubFault(parsed.fault) ? parsed.fault : null
    const clientSecret =
      parsed.clientSecret === null || typeof parsed.clientSecret === 'string' ? parsed.clientSecret : defaultSecret

    const scope: OidcStubState = { claims, userinfo, fault, clientSecret, requests: [] }
    const token = randomBytes(16).toString('base64url')
    scopedOidc.set(token, scope)
    return Response.json(
      { ok: true },
      { headers: { 'set-cookie': `${OIDC_SCOPE_COOKIE}=${token}; Path=/oidc; HttpOnly; SameSite=Lax` } },
    )
  }
  return new Response('Not found', { status: 404 })
}

/** Strips `prefix` from `pathname` when it matches as a full path segment, or returns null. */
function stripPrefix(pathname: string, prefix: string): string | null {
  if (pathname === prefix) return '/'
  if (pathname.startsWith(`${prefix}/`)) return pathname.slice(prefix.length)
  return null
}

/**
 * Starts the loopback HTTP router that mounts all external-service stubs for E2E runs on an ephemeral 127.0.0.1 port.
 */
export async function startStubServer(options: StubServerOptions = {}): Promise<StubServer> {
  const defaultOidcSecret = options.oidcClientSecret ?? DEFAULT_OIDC_CLIENT_SECRET
  const defaultScope = { current: defaultOidcScope(defaultOidcSecret) }
  const scopedOidc = new Map<string, OidcStubState>()
  const webhookDeliveries = new Map<string, RecordedWebhookDelivery[]>()
  const webhookModes = new Map<string, QueuedWebhookMode>()

  let baseUrl = ''

  const server = serve({
    hostname: '127.0.0.1',
    port: options.port ?? 0,
    silent: true,
    fetch: async (request) => {
      const url = new URL(request.url)
      const { pathname } = url

      if (pathname.startsWith('/__stub/'))
        return handleStubEndpoint(
          request,
          pathname,
          baseUrl,
          defaultOidcSecret,
          defaultScope,
          scopedOidc,
          webhookDeliveries,
          webhookModes,
        )

      const anthropicPath = stripPrefix(pathname, '/anthropic')
      if (anthropicPath !== null) return anthropicStub(await rewriteRequest(request, anthropicPath))

      const openAiPath = stripPrefix(pathname, '/openai')
      if (openAiPath !== null) return openAiStub(await rewriteRequest(request, openAiPath))

      const elevenLabsPath = stripPrefix(pathname, '/elevenlabs')
      if (elevenLabsPath !== null) return elevenLabsStub(await rewriteRequest(request, elevenLabsPath))

      if (pathname === '/oidc' || pathname.startsWith('/oidc/')) {
        const scopeToken = readNamedCookie(request.headers.get('cookie'), OIDC_SCOPE_COOKIE)
        const state = (scopeToken ? scopedOidc.get(scopeToken) : undefined) ?? defaultScope.current
        return await oidcStub(request, `${baseUrl}/oidc`, state)
      }

      const openLibraryPath = stripPrefix(pathname, '/open-library')
      if (openLibraryPath !== null) return openLibraryStub(await rewriteRequest(request, `/api${openLibraryPath}`))

      const openLibraryCoversPath = stripPrefix(pathname, '/open-library-covers')
      if (openLibraryCoversPath !== null)
        return openLibraryStub(await rewriteRequest(request, `/covers${openLibraryCoversPath}`))

      const githubApiPath = stripPrefix(pathname, '/github-api')
      if (githubApiPath !== null) {
        const response = await githubStub(await rewriteRequest(request, `/test-github/api${githubApiPath}`))
        return rewriteRedirectLocation(response, (location) => location.replace('/test-github/api', '/github-api'))
      }

      const githubRawPath = stripPrefix(pathname, '/github-raw')
      if (githubRawPath !== null) return githubStub(await rewriteRequest(request, `/test-github/raw${githubRawPath}`))

      const gutenbergPath = stripPrefix(pathname, '/gutenberg')
      if (gutenbergPath !== null) {
        const response = await gutenbergStub(await rewriteRequest(request, gutenbergPath))
        return rewriteRedirectLocation(response, (location) =>
          location.startsWith('/') ? `/gutenberg${location}` : location,
        )
      }

      const librivoxPath = stripPrefix(pathname, '/librivox')
      if (librivoxPath !== null) {
        const rewritten = new URL(request.url)
        rewritten.pathname = librivoxPath
        return librivoxStub(rewritten)
      }

      const googleBooksPath = stripPrefix(pathname, '/google-books')
      if (googleBooksPath !== null) {
        const rewritten = new URL(request.url)
        rewritten.pathname = `/books/v1${googleBooksPath}`
        return googleBooksStub(rewritten)
      }

      const readwisePath = stripPrefix(pathname, '/readwise')
      if (readwisePath !== null) return readwiseStub(await rewriteRequest(request, readwisePath))

      if (
        pathname === '/wiktionary' ||
        pathname.startsWith('/wiktionary/') ||
        pathname === '/wikipedia' ||
        pathname.startsWith('/wikipedia/')
      ) {
        return wikimediaStub(request)
      }

      const articlePath = stripPrefix(pathname, '/articles')
      if (articlePath !== null) return serveFixtureFile(ARTICLES_DIR, articlePath, 'text/html; charset=utf-8')

      /** Serves the relative `/posts/tea` link from `tests/fixtures/feeds/rss2.xml` as a distinct local article. */
      if (pathname === '/posts/tea') return serveFixtureFile(ARTICLES_DIR, 'news.html', 'text/html; charset=utf-8')

      const feedPath = stripPrefix(pathname, '/feeds')
      if (feedPath !== null) return serveFixtureFile(FEEDS_DIR, feedPath, 'application/xml; charset=utf-8')

      return new Response('Not found', { status: 404 })
    },
  })

  await server.ready()
  if (!server.url) throw new Error('Stub server started without a bound URL')
  const bound = new URL(server.url)
  const port = Number(bound.port)
  baseUrl = `http://127.0.0.1:${port}`

  return {
    url: baseUrl,
    port,
    close: async () => {
      await server.close(true)
    },
  }
}
