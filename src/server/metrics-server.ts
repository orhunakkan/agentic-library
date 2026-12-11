import { type Server, serve } from 'srvx'
import { log } from './log.ts'
import { metricsContentType, metricsText } from './metrics.ts'
import { describeError } from './redact.ts'

/**
 * Serves the metrics at `GET /metrics` on `host:port`, a listener of its own apart from the site's, so readers can't
 * reach them. `scripts/serve.ts` starts it when METRICS_PORT is set. Anything else is 404, and another method 405.
 */
export function startMetricsServer({ port, host }: { port: number; host: string }): Server {
  const server = serve({
    silent: true,
    port,
    hostname: host,
    fetch: async (request) => {
      if (new URL(request.url).pathname !== '/metrics') return new Response('Not found', { status: 404 })
      if (request.method !== 'GET' && request.method !== 'HEAD')
        return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } })
      return new Response(await metricsText(), {
        headers: { 'content-type': metricsContentType(), 'cache-control': 'no-store' },
      })
    },
  })
  /** srvx stays quiet about a listen error once `ready()` is asked, so a port in use is logged here. */
  server.ready().then(
    () => log.info('metrics listening', { url: server.url }),
    (error: unknown) =>
      log.error('metrics could not listen', { address: `${host}:${port}`, error: describeError(error) }),
  )
  return server
}
