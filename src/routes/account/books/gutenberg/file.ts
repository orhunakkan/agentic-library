import { createFileRoute } from '@tanstack/react-router'
import { handleGutenbergFile } from '~/server/gutenberg/actions'

export const Route = createFileRoute('/account/books/gutenberg/file')({
  server: { handlers: { POST: ({ request }) => handleGutenbergFile(request) } },
})
