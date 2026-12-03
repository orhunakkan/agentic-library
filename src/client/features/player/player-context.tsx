import { createContext, useContext } from 'react'
import type { AudioBookmarkItem } from '~/client/features/bookmarks/audio-bookmark-list'
import type { Aside } from '~/client/features/read-aloud/aside'
import type { ReadAloudState } from '~/client/features/read-aloud/controller'
import type { NowPlaying } from './now-playing'
import type { AudiobookControls, ReadAloudControls } from './player'
import type { Sleep, SleepChoice } from './sleep'
import type { TransportState } from './transport'

/**
 * The player's context and the hooks that read it, apart from PlayerProvider, so a page can read the player without
 * importing the provider and the speech and sync it sets up, as the repository viewer does.
 */
export type ReadAloudApi = ReadAloudControls & ReadAloudState & { supported: boolean; aside: Aside }

export interface PlayerApi extends TransportState, AudiobookControls {
  now: NowPlaying
  toPart: (value: string) => void
  playBookmark: (item: AudioBookmarkItem) => void
  expanded: boolean
  setExpanded: (expanded: boolean) => void
  focusBookmarks: boolean
  setFocusBookmarks: (focus: boolean) => void
  readAloud: ReadAloudApi
  sleep: Sleep
  sleepChoice: SleepChoice
  setSleep: (choice: SleepChoice) => void
}

export const PlayerContext = createContext<PlayerApi | null>(null)

export function usePlayer(): PlayerApi {
  const api = useContext(PlayerContext)
  if (!api) throw new Error('usePlayer outside PlayerProvider')
  return api
}

/** The player where the page has one, as the app's root gives every page; null where it doesn't. */
export function usePlayerIfAny(): PlayerApi | null {
  return useContext(PlayerContext)
}
