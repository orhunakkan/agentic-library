import { createFileRoute } from '@tanstack/react-router'
import { handleKoreaderPush } from '~/server/koreader/sync'

export const Route = createFileRoute('/koreader/syncs/progress/')({
  server: { handlers: { PUT: ({ request }) => handleKoreaderPush(request) } },
})
