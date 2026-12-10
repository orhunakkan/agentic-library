import { createFileRoute } from '@tanstack/react-router'
import { handleCspReport } from '~/server/csp-report'

export const Route = createFileRoute('/csp-report')({
  server: { handlers: { POST: ({ request }) => handleCspReport(request) } },
})
