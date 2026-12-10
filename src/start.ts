import { createMiddleware, createStart } from '@tanstack/react-start'
import { privateHeaders } from './server/private-pages'
import {
  contentSecurityPolicy,
  newNonce,
  securityHeaders,
  withHeaders,
  withPagePolicy,
} from './server/security-headers'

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
    .catch((error: unknown) =>
      import('./server/redact').then(({ logError }) => logError('feed poller could not start', error)),
    )
}

const noStoreForAccounts = createMiddleware().server(async ({ request, pathname, next }) => {
  startFeedPoller()
  const result = await next()
  const headers = privateHeaders(pathname, request.headers.get('cookie'))
  return headers ? { ...result, response: withHeaders(result.response, headers, true) } : result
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
const withSecurityHeaders = createMiddleware().server(async ({ next }) => {
  const cspNonce = newNonce()
  const result = await next({ context: { cspNonce } })
  const { headers, oidcIssuer, production } = await settingsForSite()
  const policy = contentSecurityPolicy({ nonce: cspNonce, oidcIssuer })
  return { ...result, response: withPagePolicy(withHeaders(result.response, headers), policy, production) }
})

export const startInstance = createStart(() => ({ requestMiddleware: [withSecurityHeaders, noStoreForAccounts] }))
