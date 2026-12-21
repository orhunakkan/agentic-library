import { createFileRoute } from '@tanstack/react-router'
import { handleAiReport } from '~/server/ai-reports/actions'

export const Route = createFileRoute('/account/ai-reports')({
  server: { handlers: { POST: ({ request }) => handleAiReport(request) } },
})
