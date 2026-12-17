import { createFileRoute } from '@tanstack/react-router'
import { handleOfferCover } from '~/server/book-details/actions'

export const Route = createFileRoute('/account/books/$id/offer-cover')({
  server: { handlers: { GET: ({ request, params }) => handleOfferCover(request, params.id) } },
})
