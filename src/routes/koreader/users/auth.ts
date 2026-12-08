import { createFileRoute } from '@tanstack/react-router'
import { handleKoreaderAuth } from '~/server/koreader/sync'

export const Route = createFileRoute('/koreader/users/auth')({
  server: { handlers: { GET: ({ request }) => handleKoreaderAuth(request) } },
})
