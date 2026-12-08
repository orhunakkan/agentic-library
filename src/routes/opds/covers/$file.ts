import { createFileRoute } from '@tanstack/react-router'
import { handleOpdsCover } from '~/server/opds/files'

export const Route = createFileRoute('/opds/covers/$file')({
  server: { handlers: { GET: ({ request, params }) => handleOpdsCover(request, params.file) } },
})
