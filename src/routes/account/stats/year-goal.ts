import { createFileRoute } from '@tanstack/react-router'
import { handleYearGoal } from '~/server/reading-stats/actions'

export const Route = createFileRoute('/account/stats/year-goal')({
  server: { handlers: { POST: ({ request }) => handleYearGoal(request) } },
})
