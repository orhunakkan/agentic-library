import { createFileRoute } from '@tanstack/react-router'
import { handleBooks } from '~/server/api/v1/books'

export const Route = createFileRoute('/api/v1/books/')({
  server: { handlers: { GET: ({ request }) => handleBooks(request) } },
})
