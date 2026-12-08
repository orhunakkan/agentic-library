import { createFileRoute } from '@tanstack/react-router'
import { handleOpdsShelf } from '~/server/opds/feeds'

export const Route = createFileRoute('/opds/shelves/$id')({
  server: { handlers: { GET: ({ request, params }) => handleOpdsShelf(request, params.id) } },
})
