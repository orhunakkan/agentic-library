import { createFileRoute } from '@tanstack/react-router'
import { handleQueueChange } from '~/server/listen-queue/actions'

export const Route = createFileRoute('/account/listen-queue')({
  server: { handlers: { POST: ({ request }) => handleQueueChange(request) } },
})
