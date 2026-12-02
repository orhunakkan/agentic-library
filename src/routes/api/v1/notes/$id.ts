import { createFileRoute } from '@tanstack/react-router'
import { handleNote } from '~/server/api/v1/notes'

export const Route = createFileRoute('/api/v1/notes/$id')({
  server: { handlers: { GET: ({ request, params }) => handleNote(request, params.id) } },
})
