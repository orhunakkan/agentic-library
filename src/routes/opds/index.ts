import { createFileRoute } from '@tanstack/react-router'
import { handleOpdsRoot } from '~/server/opds/feeds'

export const Route = createFileRoute('/opds/')({
  server: { handlers: { GET: ({ request }) => handleOpdsRoot(request) } },
})
