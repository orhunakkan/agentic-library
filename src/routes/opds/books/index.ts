import { createFileRoute } from '@tanstack/react-router'
import { handleOpdsBooks } from '~/server/opds/feeds'

export const Route = createFileRoute('/opds/books/')({
  server: { handlers: { GET: ({ request }) => handleOpdsBooks(request) } },
})
