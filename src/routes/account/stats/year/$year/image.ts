import { createFileRoute } from '@tanstack/react-router'
import { handleYearImage } from '~/server/reading-stats/year-image'

export const Route = createFileRoute('/account/stats/year/$year/image')({
  server: {
    handlers: {
      GET: ({ request, params }) => handleYearImage(request, params.year),
    },
  },
})
