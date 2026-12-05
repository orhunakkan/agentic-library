import { createFileRoute } from '@tanstack/react-router'
import { handleQuoteCard } from '~/server/quote-card/handler'

export const Route = createFileRoute('/account/highlights/image/$id')({
  server: {
    handlers: {
      GET: ({ request, params }) => handleQuoteCard(request, params.id),
    },
  },
})
