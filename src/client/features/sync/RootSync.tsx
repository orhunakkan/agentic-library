import { usePendingChanges } from '~/client/features/offline/use-pending-changes'
import { useReadingTime } from '~/client/features/reading-stats/reading-time'
import { useSync } from '~/client/features/sync/use-sync'

/**
 * Runs account sync, reading-time tracking, and offline highlight/bookmark flushing. Lazy-loaded from `__root.tsx`
 * only when signed in or offline so anonymous visitors on `/` do not fetch sync/offline stores.
 */
export default function RootSync({ username, offline }: { username: string | null; offline: boolean }) {
  useSync(username, offline)
  useReadingTime(username)
  usePendingChanges(username)
  return null
}
