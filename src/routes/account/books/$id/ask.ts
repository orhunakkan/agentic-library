import { createFileRoute } from '@tanstack/react-router'
import { handleListeningAsk } from '~/server/ask/listening-ask'

export const Route = createFileRoute('/account/books/$id/ask')({
  server: { handlers: { POST: ({ request, params }) => handleListeningAsk(request, params.id) } },
})
