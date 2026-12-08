import { createFileRoute } from '@tanstack/react-router'
import { handleNoteAi } from '~/server/notes/ai-actions'

export const Route = createFileRoute('/account/notes/$id/ai')({
  server: { handlers: { POST: ({ request, params }) => handleNoteAi(request, params.id) } },
})
