import { createFileRoute } from '@tanstack/react-router'
import { handleProtectedResource } from '~/server/oauth/metadata'

/** For an app that asks at the site's root rather than at the MCP server's own path. */
export const Route = createFileRoute('/.well-known/oauth-protected-resource/')({
  server: { handlers: { GET: () => handleProtectedResource() } },
})
