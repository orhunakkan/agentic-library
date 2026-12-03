import { createFileRoute } from '@tanstack/react-router'
import { handleAnkiExport } from '~/server/flashcards/export'

export const Route = createFileRoute('/account/flashcards/export/$book')({
  server: { handlers: { GET: ({ request, params }) => handleAnkiExport(request, params.book) } },
})
