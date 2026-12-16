import { createMiddleware, createStart } from '@tanstack/react-start'
import { privateHeaders, varyByLanguage } from './server/private-pages'
import {
  contentSecurityPolicy,
  newNonce,
  openerPolicy,
  securityHeaders,
  withHeaders,
  withPagePolicy,
} from './server/security-headers'

/** Whether this module has asked for the scheduled tasks; the scheduler itself starts once a process. */
let tasksAsked = false

/**
 * Starts the scheduled tasks (the sweeps and the feed poller) with the first request a process serves, in `pnpm dev`,
 * `pnpm start` and the Docker image alike. Imported here, on the server only, so none of their server modules reach
 * the browser's bundle.
 */
function startTasks() {
  if (tasksAsked) return
  tasksAsked = true
  import('./server/tasks/tasks')
    .then((tasks) => tasks.startTasks())
    .catch((error: unknown) =>
      import('./server/redact').then(({ logError }) => logError('scheduled tasks could not start', error)),
    )
}

const noStoreForAccounts = createMiddleware().server(async ({ request, pathname, next }) => {
  const result = await next()
  const headers = privateHeaders(pathname, request.headers.get('cookie'))
  return headers ? { ...result, response: withHeaders(result.response, headers, true) } : result
})

/**
 * A page's language follows the request's Accept-Language when no one is signed in, so every server-rendered page says
 * it varies by it, for shared caches.
 */
const varyPagesByLanguage = createMiddleware().server(async ({ next }) => {
  const result = await next()
  return { ...result, response: varyByLanguage(result.response) }
})

/** What the security headers need from the config, read once. The config is imported here so it stays off the client. */
let siteSettings:
  | Promise<{ headers: Record<string, string>; oidcIssuer: string | null; production: boolean }>
  | undefined
const settingsForSite = () =>
  (siteSettings ??= import('./server/config').then(({ getConfig }) => {
    const config = getConfig()
    return {
      headers: securityHeaders(config.appOrigin),
      oidcIssuer: config.oidc?.issuer ?? null,
      production: config.production,
    }
  }))

/**
 * Adds the security headers to everything the app answers, keeping any a route set itself, such as the token pages'
 * stricter Referrer-Policy. It also adds the page's Content-Security-Policy, enforced in production, with a fresh
 * nonce, which `src/router.tsx` hands to the inline scripts through the request's context. `scripts/serve.ts` adds
 * the security headers to static files too.
 */
const withSecurityHeaders = createMiddleware().server(async ({ pathname, next }) => {
  const cspNonce = newNonce()
  const result = await next({ context: { cspNonce } })
  const { headers, oidcIssuer, production } = await settingsForSite()
  const policy = contentSecurityPolicy({
    nonce: cspNonce,
    oidcIssuer,
    appRedirects: pathname === '/oauth/authorize',
  })
  const own = { ...headers, 'cross-origin-opener-policy': openerPolicy(pathname) }
  return { ...result, response: withPagePolicy(withHeaders(result.response, own), policy, production) }
})

/** The request log, imported on the first request so `node:async_hooks` stays off the client. */
let requestLog: Promise<typeof import('./server/request-log')> | undefined
function loadRequestLog() {
  requestLog ??= import('./server/request-log')
  return requestLog
}

/**
 * Serves each request under an id (`server/request-log.ts`): kept from a good incoming `x-request-id` or made new, set
 * on the response, added to every log line written meanwhile, and handed to `src/router.tsx` for the error page. One
 * `request` line records it, without the query string. It runs first, so its line has the final status.
 */
const withRequestId = createMiddleware().server(async ({ request, next }) => {
  /** Before the request's context is entered, so the scheduler's timers carry no request's id. */
  startTasks()
  const { logRequest, currentRequestId } = await loadRequestLog()
  /**
   * The prerendered offline shell gets no id: it is one file for every reader, and its id would be the reference on
   * every offline error page and sent with every server function call after.
   */
  const prerendering = process.env.TSS_PRERENDERING === 'true'
  return logRequest(request, () =>
    Promise.resolve(next({ context: { requestId: prerendering ? undefined : currentRequestId() } })),
  )
})

/** The request metrics, imported on the first request so prom-client stays off the client. */
let requestMetrics: Promise<typeof import('./server/request-metrics')> | undefined
function loadRequestMetrics() {
  requestMetrics ??= import('./server/request-metrics')
  return requestMetrics
}

/**
 * Counts and times each request the app answers (`server/metrics.ts`), labelled with its method, the id of the route
 * it matched, and its status. `scripts/serve.ts` serves them on a port of their own when METRICS_PORT is set.
 */
const withMetrics = createMiddleware().server(async ({ request, pathname, next }) => {
  const { measureAppRequest } = await loadRequestMetrics()
  return measureAppRequest(request.method, pathname, () => Promise.resolve(next()))
})

/**
 * Sends the page's request id, which the root route writes in a `request-id` meta tag, with each server function
 * call, so the lines those calls log carry the id an error page shows. Nothing outside the browser.
 */
const sendRequestId = createMiddleware({ type: 'function' }).client(({ next }) => {
  const id =
    typeof document === 'undefined'
      ? undefined
      : document.querySelector<HTMLMetaElement>('meta[name="request-id"]')?.content
  return id ? next({ headers: { 'x-request-id': id } }) : next()
})

export const startInstance = createStart(() => ({
  requestMiddleware: [withRequestId, withMetrics, withSecurityHeaders, noStoreForAccounts, varyPagesByLanguage],
  functionMiddleware: [sendRequestId],
}))
