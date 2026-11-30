import { createFileRoute } from '@tanstack/react-router'
import { handleNoteRead } from '~/server/notes/actions'

export const Route = createFileRoute('/account/notes/$id/page')({
  server: { handlers: { GET: ({ request, params }) => handleNoteRead(request, params.id) } },
})
