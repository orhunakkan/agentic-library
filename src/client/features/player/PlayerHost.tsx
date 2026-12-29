import { lazy, type ReactNode, Suspense } from 'react'
import { PlayerProvider, usePlayer } from './PlayerProvider'

const PlayerDock = lazy(() => import('./PlayerDock').then((mod) => ({ default: mod.PlayerDock })))
const SiteMotion = lazy(() => import('~/client/components/SiteMotion').then((mod) => ({ default: mod.SiteMotion })))

/** Renders the player dock (and its motion config) only once audio or read-aloud playback is active. */
function ActivePlayerDock() {
  const { now } = usePlayer()
  if (!now.source) return null
  return (
    <Suspense fallback={null}>
      <SiteMotion>
        <PlayerDock />
      </SiteMotion>
    </Suspense>
  )
}

/**
 * Wraps routes in `PlayerProvider` and mounts the lazy `PlayerDock` when playback starts. Lazy-loaded from
 * `__root.tsx` once a visitor leaves `/` so an initial homepage load fetches no audio or read-aloud code.
 */
export default function PlayerHost({ signedIn, children }: { signedIn: boolean; children: ReactNode }) {
  return (
    <PlayerProvider signedIn={signedIn}>
      {children}
      <ActivePlayerDock />
    </PlayerProvider>
  )
}
