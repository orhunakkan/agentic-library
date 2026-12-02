import { createFileRoute } from '@tanstack/react-router'
import { handleTokenCreateSignedIn } from '~/server/access-tokens/actions'

export const Route = createFileRoute('/account/tokens/new')({
  server: { handlers: { POST: ({ request }) => handleTokenCreateSignedIn(request) } },
})
