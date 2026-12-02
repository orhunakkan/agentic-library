import { createFileRoute } from '@tanstack/react-router'
import { handleWordChange } from '~/server/vocabulary/actions'

export const Route = createFileRoute('/account/vocabulary/$id')({
  server: { handlers: { POST: ({ request, params }) => handleWordChange(request, params.id) } },
})
