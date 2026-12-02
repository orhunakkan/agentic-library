import { createFileRoute } from '@tanstack/react-router'
import { handleProgress } from '~/server/api/v1/progress'

export const Route = createFileRoute('/api/v1/progress')({
  server: { handlers: { GET: ({ request }) => handleProgress(request) } },
})
