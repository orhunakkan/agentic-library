import { createFileRoute } from '@tanstack/react-router'
import { handleLibraryBulk } from '~/server/library/bulk'

export const Route = createFileRoute('/account/library/bulk')({
  server: { handlers: { POST: ({ request }) => handleLibraryBulk(request) } },
})
