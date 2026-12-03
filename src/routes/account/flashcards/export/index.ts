import { createFileRoute } from '@tanstack/react-router'
import { handleAnkiExportAll } from '~/server/flashcards/export'

export const Route = createFileRoute('/account/flashcards/export/')({
  server: { handlers: { GET: ({ request }) => handleAnkiExportAll(request) } },
})
