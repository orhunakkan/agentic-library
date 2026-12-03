import { createFileRoute } from '@tanstack/react-router'
import { handleRepoAsk } from '~/server/github-repos/ask'

export const Route = createFileRoute('/account/repos/$id/ask')({
  server: { handlers: { POST: ({ request, params }) => handleRepoAsk(request, params.id) } },
})
