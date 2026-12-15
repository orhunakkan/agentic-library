import { createFileRoute } from '@tanstack/react-router'
import { handleDuplicates } from '~/server/books/duplicates'

export const Route = createFileRoute('/account/books/duplicates')({
  server: { handlers: { POST: ({ request }) => handleDuplicates(request) } },
})
