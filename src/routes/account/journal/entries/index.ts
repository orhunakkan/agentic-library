import { createFileRoute } from '@tanstack/react-router'
import { handleEntryCreate } from '~/server/book-journal/actions'

export const Route = createFileRoute('/account/journal/entries/')({
  server: { handlers: { POST: ({ request }) => handleEntryCreate(request) } },
})
