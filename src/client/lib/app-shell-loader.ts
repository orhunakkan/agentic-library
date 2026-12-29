import type { ComponentType, ReactNode } from 'react'
import type { NavData } from '~/client/components/AppSidebar'
import type { Viewer } from '~/server/auth'

export interface AppShellProps {
  nav: NavData
  viewer: Viewer | null
  shell: 'app' | 'reader'
  children: ReactNode
}

export interface PlayerHostProps {
  signedIn: boolean
  children: ReactNode
}

export interface LoadedNonHomeShell {
  AppShell: ComponentType<AppShellProps>
  PlayerHost: ComponentType<PlayerHostProps>
}

let loaded: LoadedNonHomeShell | null = null
let pending: Promise<LoadedNonHomeShell> | null = null

/** Returns the cached non-home shell components once loaded, or null before `loadNonHomeShell()` resolves. */
export function getLoadedNonHomeShell(): LoadedNonHomeShell | null {
  return loaded
}

/**
 * Dynamically imports the app/reader chrome and audio player host once and caches them so SSR, client hydration, and
 * SPA navigations off `/` render them synchronously without Suspense re-mounts.
 */
export function loadNonHomeShell(): Promise<LoadedNonHomeShell> {
  if (loaded) return Promise.resolve(loaded)
  pending ??= import('./non-home-shell').then(
    ({ AppShell, PlayerHost }) => {
      loaded = { AppShell, PlayerHost }
      return loaded
    },
    (error) => {
      pending = null
      throw error
    },
  )
  return pending
}
