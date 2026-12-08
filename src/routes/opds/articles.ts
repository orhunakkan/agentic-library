import { createFileRoute } from '@tanstack/react-router'
import { handleOpdsArticles } from '~/server/opds/feeds'

export const Route = createFileRoute('/opds/articles')({
  server: { handlers: { GET: ({ request }) => handleOpdsArticles(request) } },
})
