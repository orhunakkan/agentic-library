import { createFileRoute } from '@tanstack/react-router'
import { handleNoteCreate } from '~/server/notes/actions'

export const Route = createFileRoute('/account/notes/')({
  server: { handlers: { POST: ({ request }) => handleNoteCreate(request) } },
})
