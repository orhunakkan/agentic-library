import { createRouter } from '@tanstack/react-router'
import { getGlobalStartContext } from '@tanstack/react-start'
import { NotFound } from './client/components/NotFound'
import { routeTree } from './routeTree.gen'

/**
 * The nonce `src/start.ts` made for this response's Content-Security-Policy, which the router puts on every inline
 * script it writes. Undefined in the browser, which needs none.
 */
function cspNonce(): string | undefined {
  const context: unknown = getGlobalStartContext()
  if (typeof context !== 'object' || context === null || !('cspNonce' in context)) return undefined
  return typeof context.cspNonce === 'string' ? context.cspNonce : undefined
}

export function getRouter() {
  return createRouter({
    routeTree,
    ssr: { nonce: cspNonce() },
    scrollRestoration: true,
    defaultPreload: 'intent',
    defaultNotFoundComponent: NotFound,
  })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
