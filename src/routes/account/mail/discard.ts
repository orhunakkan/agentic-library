import { createFileRoute } from '@tanstack/react-router'
import { handleMailDiscard } from '~/server/mail-in/actions'

export const Route = createFileRoute('/account/mail/discard')({
  server: { handlers: { POST: ({ request }) => handleMailDiscard(request) } },
})
