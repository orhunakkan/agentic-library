import { createFileRoute } from '@tanstack/react-router'
import { handleHighlights } from '~/server/api/v1/highlights'

export const Route = createFileRoute('/api/v1/highlights')({
  server: { handlers: { GET: ({ request }) => handleHighlights(request) } },
})
