import { createFileRoute } from '@tanstack/react-router'
import { handleFeedFollow } from '~/server/feeds/actions'

export const Route = createFileRoute('/account/feed/follow')({
  server: { handlers: { POST: ({ request }) => handleFeedFollow(request) } },
})
