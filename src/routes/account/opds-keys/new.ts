import { createFileRoute } from '@tanstack/react-router'
import { handleOpdsKeyCreate } from '~/server/opds/actions'

export const Route = createFileRoute('/account/opds-keys/new')({
  server: { handlers: { POST: ({ request }) => handleOpdsKeyCreate(request) } },
})
