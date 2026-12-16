import { createFileRoute } from '@tanstack/react-router'
import { handleRevoke } from '~/server/oauth/token'

export const Route = createFileRoute('/oauth/revoke')({
  server: { handlers: { POST: ({ request }) => handleRevoke(request) } },
})
