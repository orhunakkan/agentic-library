import { createFileRoute } from '@tanstack/react-router'
import { handleOidcStart } from '~/server/oidc/flow'

export const Route = createFileRoute('/oidc/start')({
  server: { handlers: { POST: ({ request }) => handleOidcStart(request) } },
})
