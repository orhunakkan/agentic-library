import { createFileRoute } from '@tanstack/react-router'
import { handleXray } from '~/server/xray/actions'

export const Route = createFileRoute('/account/xray/$book')({
  server: { handlers: { POST: ({ request, params }) => handleXray(request, params.book) } },
})
