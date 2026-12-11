import { createFileRoute } from '@tanstack/react-router'
import { handleActivityExport } from '~/server/activity/export'

export const Route = createFileRoute('/account/activity.csv')({
  server: { handlers: { GET: ({ request }) => handleActivityExport(request) } },
})
