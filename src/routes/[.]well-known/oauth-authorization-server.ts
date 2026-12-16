import { createFileRoute } from '@tanstack/react-router'
import { handleServerMetadata } from '~/server/oauth/metadata'

export const Route = createFileRoute('/.well-known/oauth-authorization-server')({
  server: { handlers: { GET: () => handleServerMetadata() } },
})
