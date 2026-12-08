import { createFileRoute } from '@tanstack/react-router'
import { handleAskThreads } from '~/server/ask-threads/actions'

export const Route = createFileRoute('/account/ask-threads/$book')({
  server: { handlers: { POST: ({ request, params }) => handleAskThreads(request, params.book) } },
})
