import { createFileRoute } from '@tanstack/react-router'
import { handleKoreaderPull } from '~/server/koreader/sync'

export const Route = createFileRoute('/koreader/syncs/progress/$document')({
  server: { handlers: { GET: ({ request, params }) => handleKoreaderPull(request, params.document) } },
})
