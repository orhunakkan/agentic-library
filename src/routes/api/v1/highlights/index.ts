import { createFileRoute } from '@tanstack/react-router'
import { handleHighlightCreate, handleHighlights } from '~/server/api/v1/highlights'

export const Route = createFileRoute('/api/v1/highlights/')({
  server: {
    handlers: {
      GET: ({ request }) => handleHighlights(request),
      POST: ({ request }) => handleHighlightCreate(request),
    },
  },
})
