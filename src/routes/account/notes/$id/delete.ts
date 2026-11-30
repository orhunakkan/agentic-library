import { createFileRoute } from '@tanstack/react-router'
import { handleNoteDelete } from '~/server/notes/actions'

export const Route = createFileRoute('/account/notes/$id/delete')({
  server: { handlers: { POST: ({ request, params }) => handleNoteDelete(request, params.id) } },
})
