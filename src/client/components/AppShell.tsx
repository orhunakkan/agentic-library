import type { ReactNode } from 'react'
import { AppSidebar, type NavData } from '~/client/components/AppSidebar'
import { SiteFooter } from '~/client/components/SiteFooter'
import { SiteMotion } from '~/client/components/SiteMotion'
import { TopBar } from '~/client/components/TopBar'
import type { Viewer } from '~/server/auth'

/**
 * The app and reader chrome (sidebar, top bar, footer, and motion config), lazy-loaded from `__root.tsx` so the
 * public homepage (`/`) never pays for app-shell menus or `motion/react`.
 */
export default function AppShell({
  nav,
  viewer,
  shell,
  children,
}: {
  nav: NavData
  viewer: Viewer | null
  shell: 'app' | 'reader'
  children: ReactNode
}) {
  return (
    <SiteMotion>
      <div className="lg:flex">
        {shell === 'app' && <AppSidebar nav={nav} viewer={viewer} />}
        <div className="min-w-0 flex-1">
          <TopBar nav={nav} viewer={viewer} alwaysShown={shell === 'reader'} />
          {children}
          <SiteFooter sourceUrl={nav.sourceUrl} signedIn={viewer !== null} />
        </div>
      </div>
    </SiteMotion>
  )
}
