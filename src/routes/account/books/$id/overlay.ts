import { createFileRoute } from '@tanstack/react-router'
import { handleOverlay } from '~/server/audiobooks/overlay'

export const Route = createFileRoute('/account/books/$id/overlay')({
  server: { handlers: { POST: ({ request, params }) => handleOverlay(request, params.id) } },
})
