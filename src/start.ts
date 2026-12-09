import { createMiddleware, createStart } from '@tanstack/react-start'
import { privateHeaders } from './server/private-pages'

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
  if (!headers) return result
  const set = (target: Headers) => {
    for (const [name, value] of Object.entries(headers)) target.set(name, value)
  }
  try {
    set(result.response.headers)
    return result
  } catch {
    const response = new Response(result.response.body, result.response)
    set(response.headers)
    return { ...result, response }
  }
})

export const startInstance = createStart(() => ({ requestMiddleware: [noStoreForAccounts] }))
