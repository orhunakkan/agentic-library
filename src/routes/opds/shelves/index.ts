import { createFileRoute } from '@tanstack/react-router'
import { handleOpdsShelves } from '~/server/opds/feeds'

export const Route = createFileRoute('/opds/shelves/')({
  server: { handlers: { GET: ({ request }) => handleOpdsShelves(request) } },
})
