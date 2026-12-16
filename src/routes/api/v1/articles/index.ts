import { createFileRoute } from '@tanstack/react-router'
import { handleArticleSave } from '~/server/api/v1/articles'

export const Route = createFileRoute('/api/v1/articles/')({
  server: { handlers: { POST: ({ request }) => handleArticleSave(request) } },
})
