import { createFileRoute } from '@tanstack/react-router'
import { handleEntryChange } from '~/server/book-journal/actions'

export const Route = createFileRoute('/account/journal/entries/$id')({
  server: { handlers: { POST: ({ request, params }) => handleEntryChange(request, params.id) } },
})
