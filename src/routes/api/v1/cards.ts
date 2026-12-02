import { createFileRoute } from '@tanstack/react-router'
import { handleCards } from '~/server/api/v1/cards'

export const Route = createFileRoute('/api/v1/cards')({
  server: { handlers: { GET: ({ request }) => handleCards(request) } },
})
