import { finishEpisode, listEpisodes, writeEpisode } from '~/client/features/player/position-store'
import {
  finishPosition,
  forgetReplacements,
  listPositions,
  type SavedPosition,
  writePosition,
} from '~/client/features/read-aloud/position-store'
import { type RecentReading, readRecent, writeRecent } from '~/client/features/reader/continue-reading'
import { inlineTokens, rememberCustomTokens } from '~/client/features/reader/custom-theme'
import {
  PREFS_AT_KEY,
  PREFS_KEY,
  parsePrefs,
  pickSynced,
  type SiteLook,
  withSynced,
} from '~/client/features/reader/prefs'
import { readItem, removeKeys, writeItem } from '~/client/lib/storage-keys'
import type { ListeningPlace, SyncedSettings } from '~/shared/sync/sync'

export const ACCOUNT_KEY = 'sync-account'
const LISTENING_PREFIXES = ['listen-pos:', 'read-aloud-pos:', 'player-pos:']

export type LocalListening =
  | { kind: 'episode'; book: string; episode: string; ms: number | null; at: number }
  | { kind: 'voice'; book: string; saved: SavedPosition | null; at: number }

export interface LocalSettings {
  values: SyncedSettings
  at: number
}

export interface LocalState {
  account: string | null
  reading: RecentReading[]
  listening: LocalListening[]
  settings: LocalSettings | null
}

export interface LocalChanges {
  account?: string
  reading?: RecentReading[]
  listening?: { replace: boolean; items: ListeningPlace[] }
  settings?: LocalSettings
}

export function readLocal(storage: Storage | null, site: SiteLook): LocalState {
  const prefs = readItem(storage, PREFS_KEY)
  const at = Number(readItem(storage, PREFS_AT_KEY))
  return {
    account: readItem(storage, ACCOUNT_KEY),
    reading: readRecent(storage),
    listening: [
      ...listEpisodes(storage).map((e): LocalListening => ({ kind: 'episode', ...e })),
      ...listPositions(storage).map((p): LocalListening => ({ kind: 'voice', ...p })),
    ],
    settings:
      prefs === null
        ? null
        : { values: pickSynced(parsePrefs(prefs, site)), at: Number.isInteger(at) && at > 0 ? at : 0 },
  }
}

function forgetListening(storage: Storage | null) {
  removeKeys(storage, (key) => LISTENING_PREFIXES.some((p) => key.startsWith(p)))
}

function writeListening(storage: Storage | null, item: ListeningPlace) {
  if (item.kind === 'episode') {
    if (item.positionMs === null) finishEpisode(storage, item.book, item.episode, item.at)
    else writeEpisode(storage, item.book, item.episode, item.positionMs, item.at)
    return
  }
  if (item.position === null) finishPosition(storage, item.book, item.at)
  else
    writePosition(storage, item.book, {
      chapter: item.chapter,
      position: item.position,
      offset: item.offset,
      at: item.at,
    })
}

export function writeLocal(storage: Storage | null, changes: LocalChanges, site: SiteLook): void {
  if (changes.reading) writeRecent(storage, changes.reading)
  if (changes.listening) {
    if (changes.listening.replace) forgetListening(storage)
    for (const item of changes.listening.items) writeListening(storage, item)
  }
  if (changes.settings) {
    const prefs = withSynced(parsePrefs(readItem(storage, PREFS_KEY), site), changes.settings.values)
    writeItem(storage, PREFS_KEY, JSON.stringify(prefs))
    writeItem(storage, PREFS_AT_KEY, String(changes.settings.at))
    /** So the reader's next load opens in the synced colours, even when it isn't open to apply them now. */
    rememberCustomTokens(storage, inlineTokens(prefs))
  }
  if (changes.account === undefined) return
  const previous = readItem(storage, ACCOUNT_KEY)
  /** Another account signed in here without the last one signing out, as after its session ended. */
  if (previous !== null && previous !== changes.account) forgetReplacements(storage)
  writeItem(storage, ACCOUNT_KEY, changes.account)
}
