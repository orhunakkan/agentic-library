/// <reference types="vite/client" />
import { msg } from '@lingui/core/macro'
import { I18nProvider } from '@lingui/react'
import { useLingui } from '@lingui/react/macro'
import {
  createRootRouteWithContext,
  HeadContent,
  Outlet,
  Scripts,
  useHydrated,
  useRouter,
  useRouterState,
} from '@tanstack/react-router'
import { lazy, type ReactNode, Suspense, useEffect, useState } from 'react'
import type { NavData } from '~/client/components/AppSidebar'
import { CommandPaletteProvider } from '~/client/components/CommandPalette'
import { RouteError } from '~/client/components/ErrorPage'
import { isPrivateBookPath, shellFor } from '~/client/components/nav-state'
import { ToastProvider } from '~/client/components/Toast'
import { AiReportsProvider } from '~/client/features/ai-reports/context'
import { registerServiceWorker } from '~/client/features/install/service-worker'
import { offlineFallback } from '~/client/features/offline/network'
import { getLoadedNonHomeShell, loadNonHomeShell } from '~/client/lib/app-shell-loader'
import { BOOT_SCRIPT } from '~/client/lib/boot-script'
import { isEmbedded } from '~/client/lib/embed'
import { rememberedPageLocale, rememberPageLocale } from '~/client/lib/page-locale'
import { browserStorage } from '~/client/lib/storage-keys'
import appCss from '~/client/styles/app.css?url'
import { getRootContext } from '~/server/account-functions'
import { getNavData } from '~/server/functions'
import { loadMessages, offlinePage, pageI18n } from '~/shared/i18n/catalogs'
import { ogLocale } from '~/shared/i18n/locales'
import { LOCALE_CATALOG_PRELOADS, NON_HOME_SHELL_PRELOADS } from '~/shared/lib/non-home-preloads'
import { SITE_NAME } from '~/shared/lib/site'
import { APPLE_TOUCH_ICON, MANIFEST_PATH, THEME_COLOR } from '~/shared/pwa/manifest'

const LazyAppShell = lazy(() => import('~/client/components/AppShell'))
const LazyPlayerHost = lazy(() => import('~/client/features/player/PlayerHost'))
const RootSync = lazy(() => import('~/client/features/sync/RootSync'))

const EMPTY_NAV: NavData = {
  stats: { books: 0, series: 0, audiobooks: 0 },
  collections: [],
  featured: [],
  sourceUrl: null,
  aiReports: false,
}

const prerendering = () =>
  import.meta.env.SSR && typeof process !== 'undefined' && process.env.TSS_PRERENDERING === 'true'

/** What `src/router.tsx` gives every route: the page's request id, for the error page's reference. */
export interface RouterContext {
  requestId: string | undefined
}

export const Route = createRootRouteWithContext<RouterContext>()({
  /**
   * Who is signed in, and the page's locale. TanStack sends this context with the page, so it carries the locale only:
   * the server loads the catalogue before rendering, the client entry before hydrating, and a navigation that changes
   * the locale here. Offline, a page keeps the language the reader last saw, which a page opened from the offline shell
   * (prerendered in English) reads from what the last page remembered.
   */
  beforeLoad: async ({ location }) => {
    const needsShell = !prerendering() && shellFor(location.pathname) !== 'home'
    try {
      const [{ viewer, locale, appOrigin }] = await Promise.all([
        getRootContext(),
        needsShell ? loadNonHomeShell() : Promise.resolve(),
      ])
      await loadMessages(locale)
      return { viewer, offline: false, shell: prerendering(), locale, appOrigin }
    } catch (error) {
      if (!offlineFallback(error)) throw error
      const shown = typeof document === 'undefined' ? undefined : document.documentElement.lang
      const [locale] = await Promise.all([
        offlinePage(rememberedPageLocale() ?? shown),
        needsShell ? loadNonHomeShell().catch(() => null) : Promise.resolve(null),
      ])
      const appOrigin = typeof window !== 'undefined' ? window.location.origin : undefined
      return { viewer: null, offline: true, shell: false, locale, appOrigin }
    }
  },
  loader: async () => {
    try {
      return await getNavData()
    } catch (error) {
      if (!offlineFallback(error)) throw error
      const { readNav } = await import('~/client/features/offline/store')
      return (await readNav<NavData>()) ?? EMPTY_NAV
    }
  },
  staleTime: Number.POSITIVE_INFINITY,
  head: ({ matches }) => {
    const { locale } = matches[0]?.context ?? {}
    const i18n = pageI18n({ locale })
    const pathname = matches.at(-1)?.pathname ?? '/'
    /**
     * Preload the active locale's message catalogue (on all SSR pages) and the lazy app/reader shell (on non-home SSR
     * pages only) so the browser fetches them in parallel with the entry bundle before hydration, while keeping `/`
     * and `/_shell.html` completely free of non-home chunks.
     */
    const localePreload =
      import.meta.env.SSR && !prerendering() && LOCALE_CATALOG_PRELOADS[i18n.locale]
        ? [{ rel: 'modulepreload', href: LOCALE_CATALOG_PRELOADS[i18n.locale] }]
        : []
    const shellPreloads =
      import.meta.env.SSR && !prerendering() && shellFor(pathname) !== 'home'
        ? NON_HOME_SHELL_PRELOADS.map((href) => ({ rel: 'modulepreload', href }))
        : []
    return {
      meta: [
        { charSet: 'utf-8' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
        { title: SITE_NAME },
        { name: 'description', content: i18n._(msg`A quiet place to read and listen.`) },
        { name: 'theme-color', content: THEME_COLOR },
        { name: 'apple-mobile-web-app-title', content: SITE_NAME },
        ...(matches.some((m) => isPrivateBookPath(m.pathname))
          ? []
          : [
              { property: 'og:site_name', content: SITE_NAME },
              { property: 'og:locale', content: ogLocale(i18n.locale) },
              { name: 'twitter:card', content: 'summary_large_image' },
            ]),
      ],
      links: [
        { rel: 'stylesheet', href: appCss },
        ...localePreload,
        ...shellPreloads,
        { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
        { rel: 'manifest', href: MANIFEST_PATH, crossOrigin: 'use-credentials' },
        { rel: 'apple-touch-icon', href: APPLE_TOUCH_ICON.src },
      ],
    }
  },
  shellComponent: RootDocument,
  component: RootComponent,
  errorComponent: RouteError,
})

/** Latches to `true` the first time `active` is true, and stays `true` for the rest of the session. */
function useStickyFlag(active: boolean): boolean {
  const [latched, setLatched] = useState(active)
  useEffect(() => {
    if (active) setLatched(true)
  }, [active])
  return latched || active
}

function AppShellFrame({
  shell,
  loadedShell,
  nav,
  viewer,
  children,
}: {
  shell: ReturnType<typeof shellFor>
  loadedShell: ReturnType<typeof getLoadedNonHomeShell>
  nav: NavData
  viewer: Awaited<ReturnType<typeof getRootContext>>['viewer']
  children: ReactNode
}) {
  if (shell === 'home') return children
  if (loadedShell) {
    return (
      <loadedShell.AppShell nav={nav} viewer={viewer} shell={shell}>
        {children}
      </loadedShell.AppShell>
    )
  }
  return (
    <Suspense fallback={null}>
      <LazyAppShell nav={nav} viewer={viewer} shell={shell}>
        {children}
      </LazyAppShell>
    </Suspense>
  )
}

function PlayerFrame({
  mountPlayer,
  loadedShell,
  signedIn,
  children,
}: {
  mountPlayer: boolean
  loadedShell: ReturnType<typeof getLoadedNonHomeShell>
  signedIn: boolean
  children: ReactNode
}) {
  if (!mountPlayer) return children
  if (loadedShell) return <loadedShell.PlayerHost signedIn={signedIn}>{children}</loadedShell.PlayerHost>
  return (
    <Suspense fallback={null}>
      <LazyPlayerHost signedIn={signedIn}>{children}</LazyPlayerHost>
    </Suspense>
  )
}

function RootComponent() {
  const nav = Route.useLoaderData()
  const { viewer, offline, shell: fromShell, locale } = Route.useRouteContext()
  const { t } = useLingui()
  const username = viewer?.username ?? null
  /**
   * The offline shell is prerendered as the home page, so a page opened from it is drawn that way until React has taken
   * the shell over. Otherwise React finds another page than the shell's, draws the document again, and `<html>` loses what the boot script set on
   * it: the dark theme and the reader's text settings.
   */
  const hydrated = useHydrated()
  const shell = useRouterState({ select: (s) => (fromShell && !hydrated ? 'home' : shellFor(s.location.pathname)) })
  /**
   * Keep the player and sync subsystems mounted once activated during a session so playback continues if the reader
   * returns to `/` and signing out still tears down sync cleanly.
   */
  const mountPlayer = useStickyFlag(shell !== 'home')
  const mountSync = useStickyFlag(username !== null || offline)

  useEffect(() => {
    document.documentElement.dataset.hydrated = 'true'
    void registerServiceWorker({
      nav: navigator,
      prod: import.meta.env.PROD,
      embedded: isEmbedded(),
    })
  }, [])
  useEffect(() => {
    if (!offline && !fromShell) rememberPageLocale(browserStorage(), locale)
  }, [offline, fromShell, locale])
  useEffect(() => {
    if (offline || fromShell) return
    let cancelled = false
    const reconcile = async () => {
      /** Anonymous visitors on `/` with no caches yet have no downloads or private copies to reconcile. */
      if (shell === 'home' && username === null) {
        if (typeof caches === 'undefined') return
        const keys = await caches.keys().catch(() => [])
        if (keys.length === 0 || cancelled) return
      }
      const { reconcileDownloads } = await import('~/client/features/offline/reconcile')
      if (!cancelled) await reconcileDownloads(username === null ? null : { username })
    }
    void reconcile()
    return () => {
      cancelled = true
    }
  }, [username, offline, fromShell, shell])

  const loadedShell = getLoadedNonHomeShell()

  return (
    <ToastProvider>
      {mountSync && (
        <Suspense fallback={null}>
          <RootSync username={username} offline={offline} />
        </Suspense>
      )}
      <AiReportsProvider value={nav.aiReports}>
        <PlayerFrame mountPlayer={mountPlayer} loadedShell={loadedShell} signedIn={viewer !== null}>
          <CommandPaletteProvider>
            {shell !== 'reader' && (
              <a
                href="#main"
                data-testid="skip-link"
                className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-xl focus:bg-accent-fill focus:px-4 focus:py-2.5 focus:text-[15px] focus:font-semibold focus:text-on-accent"
              >
                {t`Skip to content`}
              </a>
            )}
            <AppShellFrame shell={shell} loadedShell={loadedShell} nav={nav} viewer={viewer}>
              <Outlet />
            </AppShellFrame>
          </CommandPaletteProvider>
        </PlayerFrame>
      </AiReportsProvider>
    </ToastProvider>
  )
}

function RootDocument({ children }: { children: ReactNode }) {
  const { options } = useRouter()
  /** Missing only when the root route itself failed, and its error page shows in English. */
  const context = useRouterState({ select: (s) => s.matches[0]?.context })
  const i18n = pageI18n(context ?? {})
  /** The response's CSP nonce on the server; the browser hides it once read, so the hydration check skips it. */
  const nonce = options.ssr?.nonce
  /** Written for `src/router.tsx` to read back in the browser, and for server function calls to send. */
  const requestId = options.context.requestId
  return (
    <html lang={i18n.locale} suppressHydrationWarning>
      <head>
        {requestId && <meta name="request-id" content={requestId} />}
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: static pre-paint script built from constants. */}
        <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />
        <HeadContent />
      </head>
      <body>
        <I18nProvider i18n={i18n}>{children}</I18nProvider>
        <Scripts />
      </body>
    </html>
  )
}
