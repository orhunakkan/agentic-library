import { createFileRoute } from '@tanstack/react-router'
import { handleReadingStatus } from '~/server/reading-status/actions'

export const Route = createFileRoute('/account/reading-status')({
  server: { handlers: { POST: ({ request }) => handleReadingStatus(request) } },
})
