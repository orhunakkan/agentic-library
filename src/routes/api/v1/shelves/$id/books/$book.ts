import { createFileRoute } from '@tanstack/react-router'
import { handleApiShelfBook } from '~/server/api/v1/shelves'

export const Route = createFileRoute('/api/v1/shelves/$id/books/$book')({
  server: {
    handlers: {
      PUT: ({ request, params }) => handleApiShelfBook(request, params.id, params.book, true),
      DELETE: ({ request, params }) => handleApiShelfBook(request, params.id, params.book, false),
    },
  },
})
