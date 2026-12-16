import '@tanstack/react-start/server-only'
import { getConfig } from '../config.ts'
import { mcpResource } from './token.ts'

/**
 * What an app reads to connect to the MCP server with nothing but its address: that Folio itself signs its readers in
 * (RFC 9728), and where and how (RFC 8414).
 */

/** The scopes an app may ask for: to read, and to write too. */
export const OAUTH_SCOPES = ['read', 'write'] as const

/** Where RFC 9728 puts the metadata of the resource at /api/mcp. */
const RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource/api/mcp'

/**
 * What a 401's `WWW-Authenticate` adds for an app: where to find the metadata, and the scopes to ask for. A client that
 * has an access token ignores both.
 */
export const signInChallenge = (): string =>
  `resource_metadata="${getConfig().appOrigin}${RESOURCE_METADATA_PATH}", scope="${OAUTH_SCOPES.join(' ')}"`

/** The same for everyone and nobody's secret, so any site's page may read it and a cache may keep it for an hour. */
const metadata = (document: object): Response =>
  Response.json(document, {
    headers: { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=3600' },
  })

export const handleProtectedResource = (): Response =>
  metadata({
    resource: mcpResource(),
    authorization_servers: [getConfig().appOrigin],
    scopes_supported: OAUTH_SCOPES,
  })

export function handleServerMetadata(): Response {
  const { appOrigin } = getConfig()
  return metadata({
    issuer: appOrigin,
    authorization_endpoint: `${appOrigin}/oauth/authorize`,
    token_endpoint: `${appOrigin}/oauth/token`,
    revocation_endpoint: `${appOrigin}/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: OAUTH_SCOPES,
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  })
}
