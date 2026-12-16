import { createFileRoute } from '@tanstack/react-router'
import { handleToken } from '~/server/oauth/token'

export const Route = createFileRoute('/oauth/token')({
  server: { handlers: { POST: ({ request }) => handleToken(request) } },
})
