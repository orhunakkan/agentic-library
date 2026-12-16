import { createFileRoute } from '@tanstack/react-router'
import { handleApiShelfCreate, handleApiShelves } from '~/server/api/v1/shelves'

export const Route = createFileRoute('/api/v1/shelves/')({
  server: {
    handlers: {
      GET: ({ request }) => handleApiShelves(request),
      POST: ({ request }) => handleApiShelfCreate(request),
    },
  },
})
