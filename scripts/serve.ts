import { fileURLToPath } from 'node:url'
import { type ServerMiddleware, serve } from 'srvx'
import { staticMiddleware } from 'srvx/static'
import { type Config, ConfigError, parseConfig } from '../src/server/config.ts'
import { startErrorReporting } from '../src/server/error-reporting.ts'
import { log } from '../src/server/log.ts'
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
    const own = { ...(cache ? { 'cache-control': cache } : {}), ...(response.ok ? (headersFor(pathname) ?? {}) : {}) }
    /** The app's answers carry their request id already; the static files and voices get one here. */
    const requestId = { 'x-request-id': requestIdFrom(request.headers.get('x-request-id')) }
    return withHeaders(withHeaders(response, own, true), { ...securityHeaders(config.appOrigin), ...requestId })
  }

const voices =
  (dir: string): ServerMiddleware =>
  (request, next) =>
    new URL(request.url).pathname.startsWith(VOICES_PREFIX) ? voiceResponse(request, dir) : next()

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
    middleware: [
      responseHeaders(config),
      voices(config.voicesDir),
      staticMiddleware({ dir: options.clientDir ?? `${root}dist/client` }),
    ],
    fetch: (request) => entry.fetch(request),
  })
  server.ready().then(
    () => log.info('listening', { url: server.url }),
    () => {},
  )
  return server
}

if (import.meta.main) await startServer()
