import { createFileRoute } from '@tanstack/react-router'
import { handleProtectedResource } from '~/server/oauth/metadata'

export const Route = createFileRoute('/.well-known/oauth-protected-resource/api/mcp')({
  server: { handlers: { GET: () => handleProtectedResource() } },
})
