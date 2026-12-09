import { createFileRoute } from '@tanstack/react-router'
import { handleMailOpen } from '~/server/mail-in/actions'

export const Route = createFileRoute('/account/mail/open')({
  server: { handlers: { POST: ({ request }) => handleMailOpen(request) } },
})
