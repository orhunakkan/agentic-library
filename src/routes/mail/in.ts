import { createFileRoute } from '@tanstack/react-router'
import { handleMailIn } from '~/server/mail-in/receive'

export const Route = createFileRoute('/mail/in')({
  server: { handlers: { POST: ({ request }) => handleMailIn(request) } },
})
