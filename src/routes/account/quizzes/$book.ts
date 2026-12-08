import { createFileRoute } from '@tanstack/react-router'
import { handleQuizResults } from '~/server/quizzes/actions'

export const Route = createFileRoute('/account/quizzes/$book')({
  server: { handlers: { POST: ({ request, params }) => handleQuizResults(request, params.book) } },
})
