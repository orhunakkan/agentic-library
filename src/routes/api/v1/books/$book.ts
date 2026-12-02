import { createFileRoute } from '@tanstack/react-router'
import { handleBook } from '~/server/api/v1/books'

export const Route = createFileRoute('/api/v1/books/$book')({
  server: { handlers: { GET: ({ request, params }) => handleBook(request, params.book) } },
})
