import { createFileRoute } from '@tanstack/react-router'
import { handleNotes } from '~/server/api/v1/notes'

export const Route = createFileRoute('/api/v1/notes/')({
  server: { handlers: { GET: ({ request }) => handleNotes(request) } },
})
