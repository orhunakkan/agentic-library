import { createFileRoute } from '@tanstack/react-router'
import { handleRepoHighlightChange } from '~/server/repo-highlights/actions'

export const Route = createFileRoute('/account/repos/$id/highlights/$highlight')({
  server: {
    handlers: {
      POST: ({ request, params }) => handleRepoHighlightChange(request, params.id, params.highlight),
    },
  },
})
