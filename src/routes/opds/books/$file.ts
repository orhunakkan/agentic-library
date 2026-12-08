import { createFileRoute } from '@tanstack/react-router'
import { handleOpdsDownload } from '~/server/opds/files'

export const Route = createFileRoute('/opds/books/$file')({
  server: { handlers: { GET: ({ request, params }) => handleOpdsDownload(request, params.file) } },
})
