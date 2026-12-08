import { createFileRoute } from '@tanstack/react-router'
import { handleReviewAction } from '~/server/daily-review/actions'

export const Route = createFileRoute('/account/review/$id')({
  server: { handlers: { POST: ({ request, params }) => handleReviewAction(request, params.id) } },
})
