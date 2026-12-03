import { createFileRoute } from '@tanstack/react-router'
import { handleOidcCallback } from '~/server/oidc/flow'

export const Route = createFileRoute('/oidc/callback')({
  server: { handlers: { GET: ({ request }) => handleOidcCallback(request) } },
})
