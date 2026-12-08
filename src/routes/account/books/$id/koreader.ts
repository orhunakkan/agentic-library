import { createFileRoute } from '@tanstack/react-router'
import { handleKoreaderLink } from '~/server/koreader/link'

export const Route = createFileRoute('/account/books/$id/koreader')({
  server: { handlers: { POST: ({ request, params }) => handleKoreaderLink(request, params.id) } },
})
