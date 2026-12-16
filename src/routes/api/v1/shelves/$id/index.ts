import { createFileRoute } from '@tanstack/react-router'
import { handleApiShelf, handleApiShelfChange, handleApiShelfDelete } from '~/server/api/v1/shelves'

export const Route = createFileRoute('/api/v1/shelves/$id/')({
  server: {
    handlers: {
      GET: ({ request, params }) => handleApiShelf(request, params.id),
      PATCH: ({ request, params }) => handleApiShelfChange(request, params.id),
      DELETE: ({ request, params }) => handleApiShelfDelete(request, params.id),
    },
  },
})
