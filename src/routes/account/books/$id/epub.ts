import { createFileRoute } from '@tanstack/react-router'
import { handleEpubDownload } from '~/server/book-files/download'

export const Route = createFileRoute('/account/books/$id/epub')({
  server: { handlers: { GET: ({ request, params }) => handleEpubDownload(request, params.id) } },
})
