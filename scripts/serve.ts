import { fileURLToPath } from 'node:url'
import { type ServerMiddleware, serve } from 'srvx'
import { staticMiddleware } from 'srvx/static'
import { type Config, ConfigError, parseConfig } from '../src/server/config.ts'
import { startErrorReporting } from '../src/server/error-reporting.ts'
import { log } from '../src/server/log.ts'
import { startMetricsServer } from '../src/server/metrics-server.ts'
import { requestIdFrom } from '../src/server/request-log.ts'
import { securityHeaders, withHeaders } from '../src/server/security-headers.ts'
import { cacheControlFor, headersFor } from '../src/server/static-cache.ts'
import { VOICES_PREFIX, voiceResponse } from '../src/server/voices-static.ts'

const root = fileURLToPath(new URL('../', import.meta.url))

interface App {
  fetch: (request: Request) => Response | Promise<Response>
}

/**
 * Adds each response's cache and type headers, the security headers and a request id, to everything the server answers: the
 * static files, the voices and the app's own pages, which `src/start.ts` gives the same security headers.
 */
const responseHeaders =
  (config: Config): ServerMiddleware =>
  async (request, next) => {
    const response = await next()
    const pathname = new URL(request.url).pathname
    const cache = cacheControlFor(pathname)
    /** Never mark a 404 or error response under `/assets/*` as immutable; `no-cache` is safe on any status. */
    const applyCache = cache !== null && (response.ok || cache === 'no-cache')
    const own = {
      ...(applyCache ? { 'cache-control': cache } : {}),
      ...(response.ok ? (headersFor(pathname) ?? {}) : {}),
    }
    /** The app's answers carry their request id already; the static files and voices get one here. */
    const requestId = { 'x-request-id': requestIdFrom(request.headers.get('x-request-id')) }
    return withHeaders(withHeaders(response, own, true), { ...securityHeaders(config.appOrigin), ...requestId })
  }

const voices =
  (dir: string): ServerMiddleware =>
  (request, next) =>
    new URL(request.url).pathname.startsWith(VOICES_PREFIX) ? voiceResponse(request, dir) : next()

/** The metrics are served only on their own listener (METRICS_PORT), never here on the site's port. */
const noMetricsHere: ServerMiddleware = (request, next) =>
  new URL(request.url).pathname === '/metrics' ? new Response('Not found', { status: 404 }) : next()

/**
 * The largest request body the server lets the app read: reading past it fails, and the app's body readers answer
 * that as too large. It sits above the largest body Folio takes, a 25 MB message to an email-to-Folio address, so
 * that limit and each endpoint's own smaller one decide.
 */
export const MAX_REQUEST_BODY_BYTES = 32 * 1024 * 1024

export interface ServerOptions {
  /** The app's handler; the built one in `dist/server` unless given. */
  entry?: App
  /** The folder of static files; the built `dist/client` unless given. */
  clientDir?: string
  port?: number
}

export async function startServer(options: ServerOptions = {}) {
  let config: Config
  try {
    config = parseConfig(process.env)
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error
    log.error('config', { error: error.message })
    process.exit(1)
  }
  /** Loads @sentry/node only when ERROR_REPORTING_DSN is set; otherwise this does nothing. */
  await startErrorReporting(config.errorReportingDsn)
  const entry =
    options.entry ??
    ((await import(new URL('../dist/server/server.js', import.meta.url).href)) as { default: App }).default
  const server = serve({
    /** srvx's own "Listening on" line isn't in the log's format; the line below says the same. */
    silent: true,
    port: options.port ?? Number(process.env.PORT ?? 3000),
    hostname: process.env.HOST ?? '127.0.0.1',
    maxRequestBodySize: MAX_REQUEST_BODY_BYTES,
    middleware: [
      responseHeaders(config),
      noMetricsHere,
      voices(config.voicesDir),
      staticMiddleware({ dir: options.clientDir ?? `${root}dist/client` }),
    ],
    fetch: (request) => entry.fetch(request),
  })
  server.ready().then(
    () => log.info('listening', { url: server.url }),
    () => {},
  )
  /** Prometheus metrics on a listener of their own when METRICS_PORT is set, closed with the site's. */
  const metrics = config.metrics ? startMetricsServer(config.metrics) : null
  const closeSite = server.close.bind(server)
  return Object.assign(server, {
    metrics,
    close: async (closeActiveConnections?: boolean) => {
      await Promise.all([closeSite(closeActiveConnections), metrics?.close(closeActiveConnections)])
    },
  })
}

if (import.meta.main) await startServer()
