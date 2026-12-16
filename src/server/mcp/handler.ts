import '@tanstack/react-start/server-only'
import { createMcpHandler } from '@modelcontextprotocol/server'
import type { ApiError } from '../../shared/api/v1.ts'
import { parseAuthorization } from '../access-tokens/input.ts'
import { paceRead } from '../api/v1/gate.ts'
import type { WebFetchOptions } from '../articles/web-fetch.ts'
import { forbidden, NO_STORE, noStoreJson, requestIp } from '../auth.ts'
import { getConfig } from '../config.ts'
import { log } from '../log.ts'
import { signInChallenge } from '../oauth/metadata.ts'
import { logError } from '../redact.ts'
import { signedInEndpoints } from '../signed-in.ts'
import type { McpReader } from './tool.ts'
import { folioServer } from './tools.ts'

/** The largest JSON-RPC message taken: the longest is a highlight to save, with its words, the ones around it and a note. */
export const MCP_MAX_BODY_BYTES = 64 * 1024

/**
 * The MCP endpoint's gate is the public API's: a token whose scope covers `read` (every token's does), paced with the
 * API's reads. It alone takes connected apps' tokens, and checks the `Origin` itself (`fromKnownOrigin`).
 */
const gate = signedInEndpoints<ApiError>({ via: 'api', scope: 'read', apps: true, maxBytes: MCP_MAX_BODY_BYTES })

/** The sites whose pages may call the endpoint, besides Folio's own: Claude's, in case it sends an `Origin`. */
const MCP_ORIGINS: ReadonlySet<string> = new Set(['https://claude.ai', 'https://claude.com'])
/** The most of a refused `Origin` the log keeps. */
const ORIGIN_LOGGED = 200

/**
 * Whether a request comes from no page at all, as a program's does, or from one that may call the endpoint. MCP asks
 * for the check against DNS rebinding, where a page's own name is pointed at this server: such a page sends its own
 * origin. A page let through still can't act for a reader, as the endpoint takes a token and never the cookie, and
 * sends no CORS header. A refusal is logged, so an owner whose app can't connect can see why.
 */
function fromKnownOrigin(request: Request): boolean {
  const origin = request.headers.get('origin')
  if (origin === null || origin === getConfig().appOrigin || MCP_ORIGINS.has(origin)) return true
  log.warn('mcp origin refused', { origin: origin.slice(0, ORIGIN_LOGGED) })
  return false
}

/** No token: 401, as the API answers. */
function signedOut(): Response {
  const response = noStoreJson(401, { error: 'signed_out' })
  response.headers.set('www-authenticate', 'Bearer')
  return response
}

/** Adds to a 401's challenge where an app signs its reader in, so one that has only this address can find the way. */
function withWayIn(response: Response): Response {
  const challenge = response.headers.get('www-authenticate')
  if (response.status === 401 && challenge)
    response.headers.set('www-authenticate', `${challenge}${challenge === 'Bearer' ? '' : ','} ${signInChallenge()}`)
  return response
}

export interface McpOptions {
  /** Stands in for the AI provider's API in tests. */
  fetch?: typeof fetch
  /** Stands in for the web an article is fetched from, in tests. */
  web?: WebFetchOptions
}

/**
 * Serves Folio's MCP server over Streamable HTTP, stateless: each POST is answered on its own by a fresh server bound
 * to the token's reader, with no session id. Only an access token or a connected app's gets in. The session cookie
 * doesn't, so a page can't drive an agent's endpoint with the reader's cookie, and every question asked here names its
 * token or app.
 * GET (a server-to-client stream) and DELETE (ending a session) reach the SDK too, which answers them 405, as a
 * server without sessions does.
 */
export async function handleMcp(request: Request, options: McpOptions = {}): Promise<Response> {
  if (!fromKnownOrigin(request)) return forbidden()
  if (parseAuthorization(request.headers.get('authorization')).kind === 'none') return withWayIn(signedOut())
  const isPost = request.method === 'POST'
  const answered = await gate.post(
    request,
    {
      log: 'mcp',
      body: isPost ? { json: MCP_MAX_BODY_BYTES } : 'none',
      before: paceRead,
      /** MCP dropped JSON-RPC batches in 2025-06-18; the SDK still runs them, and each would be a call unpaced. */
      parse: (value) => (Array.isArray(value) ? null : value),
    },
    async ({ session, db, tokenId, appId, scope, input }) => {
      const reader: McpReader = {
        db,
        userId: session.userId,
        scope: scope ?? 'read',
        tokenId,
        appId,
        ip: requestIp(request),
        fetch: options.fetch,
        web: options.web,
      }
      const mcp = createMcpHandler(() => folioServer(reader), {
        onerror: (error) => logError('mcp', error),
      })
      const response = await mcp.fetch(request, { parsedBody: input })
      response.headers.set('cache-control', NO_STORE)
      return response
    },
  )
  return withWayIn(answered)
}
