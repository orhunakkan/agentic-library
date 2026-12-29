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
import { type ReactNode, useEffect } from 'react'
import { AppSidebar, type NavData } from '~/client/components/AppSidebar'
import { CommandPaletteProvider } from '~/client/components/CommandPalette'
import { RouteError } from '~/client/components/ErrorPage'
import { isPrivateBookPath, shellFor } from '~/client/components/nav-state'
import { SiteFooter } from '~/client/components/SiteFooter'
import { SiteMotion } from '~/client/components/SiteMotion'
import { ToastProvider } from '~/client/components/Toast'
import { TopBar } from '~/client/components/TopBar'
import { AiReportsProvider } from '~/client/features/ai-reports/ReportAnswer'
import { registerServiceWorker } from '~/client/features/install/service-worker'
import { offlineFallback } from '~/client/features/offline/network'
import { reconcileDownloads } from '~/client/features/offline/reconcile'
import { readNav } from '~/client/features/offline/store'
import { usePendingChanges } from '~/client/features/offline/use-pending-changes'
import { PlayerDock } from '~/client/features/player/PlayerDock'
import { PlayerProvider } from '~/client/features/player/PlayerProvider'
import { useReadingTime } from '~/client/features/reading-stats/reading-time'
import { useSync } from '~/client/features/sync/use-sync'
import { BOOT_SCRIPT } from '~/client/lib/boot-script'
import { isEmbedded } from '~/client/lib/embed'
import { rememberedPageLocale, rememberPageLocale } from '~/client/lib/page-locale'
import { browserStorage } from '~/client/lib/storage-keys'
import appCss from '~/client/styles/app.css?url'
import { getRootContext } from '~/server/account-functions'
import { getNavData } from '~/server/functions'
import { loadMessages, offlinePage, pageI18n } from '~/shared/i18n/catalogs'
import { ogLocale } from '~/shared/i18n/locales'
import { SITE_NAME } from '~/shared/lib/site'
import { APPLE_TOUCH_ICON, MANIFEST_PATH, THEME_COLOR } from '~/shared/pwa/manifest'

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
  beforeLoad: async () => {
    try {
      const { viewer, locale, appOrigin } = await getRootContext()
      await loadMessages(locale)
      return { viewer, offline: false, shell: prerendering(), locale, appOrigin }
    } catch (error) {
      if (!offlineFallback(error)) throw error
      const shown = typeof document === 'undefined' ? undefined : document.documentElement.lang
      const locale = await offlinePage(rememberedPageLocale() ?? shown)
      const appOrigin = typeof window !== 'undefined' ? window.location.origin : undefined
      return { viewer: null, offline: true, shell: false, locale, appOrigin }
    }
  },
  loader: async () => {
    try {
      return await getNavData()
    } catch (error) {
      if (!offlineFallback(error)) throw error
      return (await readNav<NavData>()) ?? EMPTY_NAV
    }
  },
  staleTime: Number.POSITIVE_INFINITY,
  head: ({ matches }) => {
    const { locale } = matches[0]?.context ?? {}
    const i18n = pageI18n({ locale })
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

function RootComponent() {
  const nav = Route.useLoaderData()
  const { viewer, offline, shell: fromShell, locale } = Route.useRouteContext()
  const { t } = useLingui()
  const username = viewer?.username ?? null
  useSync(username, offline)
  useReadingTime(username)
  /**
   * The offline shell is prerendered as the home page, so a page opened from it is drawn that way until React has taken
   * the shell over. Otherwise React finds another page than the shell's, draws the document again, and `<html>` loses what the boot script set on
   * it: the dark theme and the reader's text settings.
   */
  const hydrated = useHydrated()
  const shell = useRouterState({ select: (s) => (fromShell && !hydrated ? 'home' : shellFor(s.location.pathname)) })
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
    if (!offline && !fromShell) void reconcileDownloads(username === null ? null : { username })
  }, [username, offline, fromShell])
  return (
    <SiteMotion>
      <ToastProvider>
        <SendChangesMadeOffline username={username} />
        <AiReportsProvider value={nav.aiReports}>
          <PlayerProvider signedIn={viewer !== null}>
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
              {shell === 'home' ? (
                <Outlet />
              ) : (
                <div className="lg:flex">
                  {shell === 'app' && <AppSidebar nav={nav} viewer={viewer} />}
                  <div className="min-w-0 flex-1">
                    <TopBar nav={nav} viewer={viewer} alwaysShown={shell === 'reader'} />
                    <Outlet />
                    <SiteFooter sourceUrl={nav.sourceUrl} signedIn={viewer !== null} />
                  </div>
                </div>
              )}
              <PlayerDock />
            </CommandPaletteProvider>
          </PlayerProvider>
        </AiReportsProvider>
      </ToastProvider>
    </SiteMotion>
  )
}

/**
 * Sends the highlights and bookmarks changed offline, beside `useSync`. It sits inside the toast provider, which the
 * root component renders, to say in a toast what the server refused.
 */
function SendChangesMadeOffline({ username }: { username: string | null }) {
  usePendingChanges(username)
  return null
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
