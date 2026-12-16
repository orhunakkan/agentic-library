import {
  type AnyRoute,
  type AnyRouter,
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { type ReactNode, StrictMode } from 'react'
import type { Role } from '~/shared/permissions'
import type { TestLocale } from './i18n'
import { hookElement, type Mounted, type MountedHook, mount } from './mount'

/** How to mount: `strict` puts the whole tree in React's strict mode, which runs every effect twice on mount. */
export interface MountOptions {
  strict?: boolean
  /** What the route's own POST handler put in the context with `next`, as a loader reads it on the server. */
  serverContext?: object
}

/** What the app's root route puts in its context, as far as the components under test read it. */
export interface TestRouteContext {
  viewer?: { username: string; role?: Role } | null
  /** True when the root route found no network, as `__root.tsx` sets it. */
  offline?: boolean
  /**
   * True when the page started from the prerendered app shell, which the service worker serves offline: its root
   * context is the prerender's, so it says neither offline nor signed in.
   */
  shell?: boolean
  /** The page's locale, English unless a test asks for the pseudo-locale; its messages come with it, as in the app. */
  locale?: TestLocale
}

/**
 * Renders `ui` inside a TanStack router on memory history, at `url`, with `context` as the root route's context.
 * Every path matches, so `<Link>`, `useRouter`, `useRouterState` and `useRouteContext({ from: '__root__' })` work
 * as they do in the app. Resolves once the router has loaded and the component is on the page.
 */
export async function mountAt(
  url: string,
  ui: ReactNode,
  context: TestRouteContext = {},
  options: MountOptions = {},
): Promise<AnyRouter> {
  return (await mountRouterAt(url, ui, context, options)).router
}

async function mountRouterAt(
  url: string,
  ui: ReactNode,
  context: TestRouteContext,
  options: MountOptions = {},
): Promise<{ router: AnyRouter; mounted: Mounted }> {
  const root = createRootRouteWithContext<TestRouteContext>()()
  const anyPath = createRoute({ getParentRoute: () => root, path: '$', component: () => ui })
  return mountRouter(root.addChildren([anyPath]), url, context, options)
}

/** Loads a router for `routeTree` on memory history at `url`, then puts it on the page. */
async function mountRouter(
  routeTree: AnyRoute,
  url: string,
  context: TestRouteContext,
  { strict = false, serverContext }: MountOptions = {},
): Promise<{ router: AnyRouter; mounted: Mounted }> {
  const locale = context.locale ?? 'en'
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [url] }),
    context: { ...context, locale },
    additionalContext: { serverContext },
  })
  await router.load()
  const app = <RouterProvider router={router} />
  return { router, mounted: mount(strict ? <StrictMode>{app}</StrictMode> : app, { locale }) }
}

/**
 * Renders a React hook inside the same router as `mountAt`, for hooks that read it (`useRouter`, `useRouteContext`),
 * and returns its latest result. `wrap` puts providers around it, such as `ToastProvider`.
 */
export async function mountHookAt<P, R>(
  url: string,
  useHook: (props: P) => R,
  props: NoInfer<P>,
  {
    context = {},
    wrap = (children) => children,
  }: { context?: TestRouteContext; wrap?: (children: ReactNode) => ReactNode } = {},
): Promise<MountedHook<P, R> & { router: AnyRouter }> {
  const { element, handle } = hookElement(useHook, props)
  const { router, mounted } = await mountRouterAt(url, wrap(element), context)
  return Object.assign(handle(mounted), { router })
}

/** What the app's root loader returns, as far as the pages under test read it. */
export interface TestNavData {
  sourceUrl: string | null
}

/**
 * Renders one of the app's own file routes at `path`, under a stand-in root whose loader returns `nav`, the way the
 * generated route tree attaches it. The route's own loader runs, so mock the server functions it calls. A route with
 * a parameter gives its pattern as `path` and the address to open as `url`; `context` is the root route's context.
 * `wrap` puts providers around the page, as the app's root does, such as `ToastProvider`.
 */
export async function mountRoute(
  route: AnyRoute,
  path: string,
  nav: TestNavData,
  {
    url = path,
    context = {},
    wrap = (children) => children,
    serverContext,
  }: {
    url?: string
    context?: TestRouteContext
    wrap?: (children: ReactNode) => ReactNode
    serverContext?: object
  } = {},
): Promise<AnyRouter> {
  return mountRoutes([{ route, path }], nav, { url, context, wrap, serverContext })
}

/**
 * Renders several of the app's own file routes under one stand-in root, as `mountRoute` does for one, so a test can
 * follow a redirect from one route to another. `url` is the address to open.
 */
export async function mountRoutes(
  routes: readonly { route: AnyRoute; path: string }[],
  nav: TestNavData,
  {
    url,
    context = {},
    wrap = (children) => children,
    serverContext,
  }: {
    url: string
    context?: TestRouteContext
    wrap?: (children: ReactNode) => ReactNode
    serverContext?: object
  },
): Promise<AnyRouter> {
  const root = createRootRouteWithContext<TestRouteContext>()({ loader: () => nav, component: () => wrap(<Outlet />) })
  /** The generated tree attaches each file route this way; its types only fit inside that tree. */
  const attached = routes.map(({ route, path }) =>
    route.update({ id: path, path, getParentRoute: () => root } as never),
  )
  return (await mountRouter(root.addChildren(attached), url, context, { serverContext })).router
}
