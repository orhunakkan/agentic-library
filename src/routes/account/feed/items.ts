import { createFileRoute } from '@tanstack/react-router'
import { handleFeedItems } from '~/server/feeds/actions'

export const Route = createFileRoute('/account/feed/items')({
  server: { handlers: { POST: ({ request }) => handleFeedItems(request) } },
})
