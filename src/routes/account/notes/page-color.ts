import { createFileRoute } from '@tanstack/react-router'
import { handleNotesPageColor } from '~/server/notes/actions'

export const Route = createFileRoute('/account/notes/page-color')({
  server: { handlers: { POST: ({ request }) => handleNotesPageColor(request) } },
})
