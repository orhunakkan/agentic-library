import { log } from './log.ts'
import { currentRequestId, noteRequestUser, type RequestContext, requestContext } from './request-context.ts'
import { withHeaders } from './security-headers.ts'

export { currentRequestId, noteRequestUser }

/** An id a client or a proxy sent: 1 to 64 letters, digits and dashes, so it is safe to echo and to log. */
const GOOD_ID = /^[A-Za-z0-9-]{1,64}$/

/** Requests too frequent or too plain to log a line each: health checks and the static files. */
const QUIET = /^\/(healthz$|favicon\.svg$|assets\/|run-code\/|voices\/|icons\/)/

/** The request's id: the incoming `x-request-id` when it is a good one, or a new random UUID. */
export function requestIdFrom(given: string | null): string {
  return given && GOOD_ID.test(given) ? given : crypto.randomUUID()
}

/**
 * Serves a request under its id: every `log` call made meanwhile carries it, the response gets it as `x-request-id`,
 * and one `request` line records the method, the path without its query (which can carry tokens), the status, the
 * time taken and the signed-in reader. A handler that throws is logged as a 500 and the error passed on.
 */
export async function logRequest<R extends { response: Response }>(
  request: Request,
  next: () => Promise<R>,
): Promise<R> {
  const path = new URL(request.url).pathname
  const context: RequestContext = { requestId: requestIdFrom(request.headers.get('x-request-id')), path }
  const started = performance.now()
  const line = (status: number) => {
    if (QUIET.test(path)) return
    const ms = Math.round(performance.now() - started)
    log.info('request', { method: request.method, path, status, ms, userId: context.userId })
  }
  return requestContext.run(context, async () => {
    let result: R
    try {
      result = await next()
    } catch (error) {
      line(500)
      throw error
    }
    line(result.response.status)
    return { ...result, response: withHeaders(result.response, { 'x-request-id': context.requestId }, true) }
  })
}
