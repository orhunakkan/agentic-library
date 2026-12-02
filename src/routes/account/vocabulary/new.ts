import { createFileRoute } from '@tanstack/react-router'
import { handleWordSave } from '~/server/vocabulary/actions'

export const Route = createFileRoute('/account/vocabulary/new')({
  server: { handlers: { POST: ({ request }) => handleWordSave(request) } },
})
