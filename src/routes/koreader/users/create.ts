import { createFileRoute } from '@tanstack/react-router'
import { handleKoreaderRegister } from '~/server/koreader/sync'

export const Route = createFileRoute('/koreader/users/create')({
  server: { handlers: { POST: () => handleKoreaderRegister() } },
})
