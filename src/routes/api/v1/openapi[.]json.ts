import { createFileRoute } from '@tanstack/react-router'
import { handleOpenApi } from '~/server/api/v1/openapi'

export const Route = createFileRoute('/api/v1/openapi.json')({
  server: { handlers: { GET: () => handleOpenApi() } },
})
