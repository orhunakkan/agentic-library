import { createFileRoute } from '@tanstack/react-router'
import { handleChange } from '~/server/highlights/actions'
import { handleOpen } from '~/server/highlights/open'

export const Route = createFileRoute('/account/highlights/$id')({
  server: {
    handlers: {
      GET: ({ request, params }) => handleOpen(request, params.id),
      POST: ({ request, params }) => handleChange(request, params.id),
    },
  },
})
