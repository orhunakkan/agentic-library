import { createRouter } from '@tanstack/react-router'
import { getGlobalStartContext } from '@tanstack/react-start'
import { RouteError } from './client/components/ErrorPage'
import { NotFound } from './client/components/NotFound'
import { routeTree } from './routeTree.gen'

/**
 * A string the request middlewares in `src/start.ts` put in the request's context; undefined in the browser, and when
 * the router is made outside a request (TanStack makes one to resolve a server function's redirect), where
 * `getGlobalStartContext` throws.
 */
function fromRequest(key: 'cspNonce' | 'requestId'): string | undefined {
  let context: unknown
  try {
    context = getGlobalStartContext()
  } catch {
    return undefined
  }
  if (typeof context !== 'object' || context === null || !(key in context)) return undefined
  const value: unknown = (context as Record<string, unknown>)[key]
  return typeof value === 'string' ? value : undefined
}

/** The request id the server wrote into the page, read back in the browser so hydration matches. */
function pageRequestId(): string | undefined {
  if (typeof document === 'undefined') return undefined
  return document.querySelector<HTMLMetaElement>('meta[name="request-id"]')?.content || undefined
}

export function getRouter() {
  return createRouter({
    routeTree,
    /** The page's request id, for the error page's reference: the server's on the server, the page's in the browser. */
    context: { requestId: fromRequest('requestId') ?? pageRequestId() },
    /** The response's CSP nonce, which the router puts on every inline script it writes. */
    ssr: { nonce: fromRequest('cspNonce') },
    scrollRestoration: true,
    defaultPreload: 'intent',
    defaultNotFoundComponent: NotFound,
    /** Every failed route shows the error page with its reference, on the server too, not the router's own box. */
    defaultErrorComponent: RouteError,
  })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
