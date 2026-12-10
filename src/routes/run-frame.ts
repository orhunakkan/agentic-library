import { createFileRoute } from '@tanstack/react-router'
import { runFrameResponse } from '~/client/features/run-code/sandbox/frame-source'
import { getConfig } from '~/server/config'

/** The sandboxed frame that runs readers' code, under its own Content-Security-Policy (see `runFrameResponse`). */
export const Route = createFileRoute('/run-frame')({
  server: { handlers: { GET: () => runFrameResponse(getConfig().appOrigin) } },
})
