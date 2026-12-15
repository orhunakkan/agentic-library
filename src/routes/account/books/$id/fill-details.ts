import { createFileRoute } from '@tanstack/react-router'
import { handleFillDetails } from '~/server/book-details/actions'

export const Route = createFileRoute('/account/books/$id/fill-details')({
  server: { handlers: { POST: ({ request, params }) => handleFillDetails(request, params.id) } },
})
