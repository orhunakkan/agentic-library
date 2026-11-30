import { createFileRoute } from '@tanstack/react-router'
import { handleNoteChange } from '~/server/notes/actions'

export const Route = createFileRoute('/account/notes/$id/')({
  server: { handlers: { POST: ({ request, params }) => handleNoteChange(request, params.id) } },
})
