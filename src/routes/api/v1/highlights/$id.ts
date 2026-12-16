import { createFileRoute } from '@tanstack/react-router'
import { handleHighlight, handleHighlightChange, handleHighlightDelete } from '~/server/api/v1/highlights'

export const Route = createFileRoute('/api/v1/highlights/$id')({
  server: {
    handlers: {
      GET: ({ request, params }) => handleHighlight(request, params.id),
      PATCH: ({ request, params }) => handleHighlightChange(request, params.id),
      DELETE: ({ request, params }) => handleHighlightDelete(request, params.id),
    },
  },
})
