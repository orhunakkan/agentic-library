import { createFileRoute } from '@tanstack/react-router'
import { handleGutenbergSearch } from '~/server/gutenberg/actions'

export const Route = createFileRoute('/account/books/gutenberg/search')({
  server: { handlers: { POST: ({ request }) => handleGutenbergSearch(request) } },
})
