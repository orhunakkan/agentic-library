import { describe, expect, it } from 'vitest'
import { getConfig } from '~/server/config'
import { handleProtectedResource, handleServerMetadata } from '~/server/oauth/metadata'

const origin = getConfig().appOrigin

describe('what an app reads to find its way in', () => {
  it('names Folio’s MCP server as the resource, and Folio as what signs a reader in to it', async () => {
    expect(await handleProtectedResource().json()).toEqual({
      resource: `${origin}/api/mcp`,
      authorization_servers: [origin],
      scopes_supported: ['read', 'write'],
    })
  })

  it('names the endpoints and what they take', async () => {
    expect(await handleServerMetadata().json()).toEqual({
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      revocation_endpoint: `${origin}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ['read', 'write'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    })
  })

  it('may be read by any site’s page, and kept for an hour', () => {
    for (const response of [handleProtectedResource(), handleServerMetadata()]) {
      expect(response.headers.get('access-control-allow-origin')).toBe('*')
      expect(response.headers.get('cache-control')).toBe('public, max-age=3600')
      expect(response.headers.get('content-type')).toMatch(/^application\/json/)
    }
  })
})
