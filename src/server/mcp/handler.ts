import '@tanstack/react-start/server-only'
import { createMcpHandler } from '@modelcontextprotocol/server'
import type { ApiError } from '../../shared/api/v1.ts'
import { parseAuthorization } from '../access-tokens/input.ts'
import { paceRead } from '../api/v1/gate.ts'
import type { WebFetchOptions } from '../articles/web-fetch.ts'
import { NO_STORE, noStoreJson, requestIp } from '../auth.ts'
import { logError } from '../redact.ts'
import { signedInEndpoints } from '../signed-in.ts'
import type { McpReader } from './tool.ts'
import { folioServer } from './tools.ts'

/** The largest JSON-RPC message taken: the longest is a highlight to save, with its words, the ones around it and a note. */
export const MCP_MAX_BODY_BYTES = 64 * 1024

/**
 * The MCP endpoint's gate is the public API's: a token whose scope covers `read` (every token's does), from no other
 * site's page, paced with the API's reads.
 */
const gate = signedInEndpoints<ApiError>({ via: 'api', scope: 'read', maxBytes: MCP_MAX_BODY_BYTES })

/** No token: 401 with a bare Bearer challenge, as the API answers. */
function signedOut(): Response {
  const response = noStoreJson(401, { error: 'signed_out' })
  response.headers.set('www-authenticate', 'Bearer')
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
 * to the token's reader, with no session id. Only a personal access token gets in. The session cookie doesn't, so a
 * page can't drive an agent's endpoint with the reader's cookie, and every question asked here names its token.
 * GET (a server-to-client stream) and DELETE (ending a session) reach the SDK too, which answers them 405, as a
 * server without sessions does.
 */
export function handleMcp(request: Request, options: McpOptions = {}): Promise<Response> {
  if (parseAuthorization(request.headers.get('authorization')).kind === 'none') return Promise.resolve(signedOut())
  const isPost = request.method === 'POST'
  return gate.post(
    request,
    {
      log: 'mcp',
      body: isPost ? { json: MCP_MAX_BODY_BYTES } : 'none',
      before: paceRead,
      /** MCP dropped JSON-RPC batches in 2025-06-18; the SDK still runs them, and each would be a call unpaced. */
      parse: (value) => (Array.isArray(value) ? null : value),
    },
    async ({ session, db, tokenId, scope, input }) => {
      const reader: McpReader = {
        db,
        userId: session.userId,
        scope: scope ?? 'read',
        tokenId,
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
}
