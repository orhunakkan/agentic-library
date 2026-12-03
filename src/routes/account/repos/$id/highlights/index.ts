import { createFileRoute } from '@tanstack/react-router'
import { handleRepoHighlightCreate } from '~/server/repo-highlights/actions'

export const Route = createFileRoute('/account/repos/$id/highlights/')({
  server: { handlers: { POST: ({ request, params }) => handleRepoHighlightCreate(request, params.id) } },
})
