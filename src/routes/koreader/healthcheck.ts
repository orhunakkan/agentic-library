import { createFileRoute } from '@tanstack/react-router'
import { handleKoreaderHealthcheck } from '~/server/koreader/sync'

export const Route = createFileRoute('/koreader/healthcheck')({
  server: { handlers: { GET: () => handleKoreaderHealthcheck() } },
})
