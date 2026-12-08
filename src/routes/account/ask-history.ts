import { createFileRoute } from '@tanstack/react-router'
import { handleAskHistorySetting } from '~/server/ask-threads/actions'

export const Route = createFileRoute('/account/ask-history')({
  server: { handlers: { POST: ({ request }) => handleAskHistorySetting(request) } },
})
