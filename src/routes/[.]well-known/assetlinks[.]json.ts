import { createFileRoute } from '@tanstack/react-router'
import { handleAssetLinks } from '~/server/android/asset-links'

export const Route = createFileRoute('/.well-known/assetlinks.json')({
  server: { handlers: { GET: () => handleAssetLinks() } },
})
