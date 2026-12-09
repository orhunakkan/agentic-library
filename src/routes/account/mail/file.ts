import { createFileRoute } from '@tanstack/react-router'
import { handleMailFile } from '~/server/mail-in/actions'

export const Route = createFileRoute('/account/mail/file')({
  server: { handlers: { POST: ({ request }) => handleMailFile(request) } },
})
