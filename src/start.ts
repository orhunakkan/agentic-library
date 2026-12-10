import { createMiddleware, createStart } from '@tanstack/react-start'
import { privateHeaders } from './server/private-pages'
import { securityHeaders, withHeaders } from './server/security-headers'

/** Whether this module has asked for the feed poller; the poller itself starts once a process. */
let feedPollerAsked = false

/**
 * Starts the feed poller with the first request a process serves, in `pnpm dev`, `pnpm start` and the Docker image
 * alike. Imported here, on the server only, so none of its server modules reach the browser's bundle.
 */
function startFeedPoller() {
  if (feedPollerAsked) return
  feedPollerAsked = true
  import('./server/feeds/poller')
    .then((poller) => poller.startFeedPoller())
    .catch((error: unknown) => console.error('[feed poller] could not start', error))
}

const noStoreForAccounts = createMiddleware().server(async ({ request, pathname, next }) => {
  startFeedPoller()
  const result = await next()
  const headers = privateHeaders(pathname, request.headers.get('cookie'))
  return headers ? { ...result, response: withHeaders(result.response, headers, true) } : result
})

/** The security headers for the site's origin, read once. The config is imported here so it stays off the client. */
let siteHeaders: Promise<Record<string, string>> | undefined
const headersForSite = () =>
  (siteHeaders ??= import('./server/config').then(({ getConfig }) => securityHeaders(getConfig().appOrigin)))

/**
 * Adds the security headers to everything the app answers, keeping any a route set itself, such as the token pages'
 * stricter Referrer-Policy. `scripts/serve.ts` adds them to static files too.
 */
const withSecurityHeaders = createMiddleware().server(async ({ next }) => {
  const result = await next()
  return { ...result, response: withHeaders(result.response, await headersForSite()) }
})

export const startInstance = createStart(() => ({ requestMiddleware: [withSecurityHeaders, noStoreForAccounts] }))
