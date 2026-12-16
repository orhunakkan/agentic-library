import { createFileRoute } from '@tanstack/react-router'
import { handleArticleChange, handleArticleDelete } from '~/server/api/v1/articles'

export const Route = createFileRoute('/api/v1/articles/$book')({
  server: {
    handlers: {
      PATCH: ({ request, params }) => handleArticleChange(request, params.book),
      DELETE: ({ request, params }) => handleArticleDelete(request, params.book),
    },
  },
})
