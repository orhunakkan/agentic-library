import { dismissOffer, offerDismissed } from '~/client/features/read-aloud/position-store'
import { folioVoiceLike, type VoiceLike } from '~/client/features/read-aloud/voices'
import {
  ENGINE_BYTES,
  type FolioVoice,
  filesFreedBy,
  folioVoicesFor,
  voiceFiles,
} from '~/shared/read-aloud/folio-voices'
import type { DownloadOutcome, VoiceStore } from './voice-store'

export interface LocalVoiceState {
  id: string
  engine: FolioVoice['engine']
  voice: VoiceLike
  state: 'absent' | 'downloading' | 'ready'
  percent: number
  bytes: number
}

export interface LocalState {
  voices: LocalVoiceState[]
  offer: boolean
  slow: boolean
  removable: number
}

export const NO_LOCAL: LocalState = { voices: [], offer: false, slow: false, removable: 0 }

/** How a download ended, with the size it was offered at, which a `no_room` notice names. */
export interface DownloadFinished {
  voice: FolioVoice
  outcome: DownloadOutcome
  bytes: number
}

export interface FolioDownloadsDeps {
  voiceStore: VoiceStore
  storage: Storage | null
  locale?: string
  /** Called when what `local` shows changes outside `refresh`, `download` and `remove`, such as download progress. */
  onChange: () => void
}

export interface FolioDownloads {
  /** What the store has downloaded, kept for `local`; a failure counts as none. */
  refresh: () => Promise<FolioVoice[]>
  local: (lang: string) => LocalState
  /** Resolves once the download ends and the downloaded list is fresh, or null when it can't start. */
  download: (id: string, lang: string) => Promise<DownloadFinished | null>
  cancel: () => void
  /** Removes the language's Folio voices and resolves with them once the downloaded list is fresh. */
  remove: (lang: string) => Promise<FolioVoice[]>
  dismissOffer: () => void
  noteSlow: () => void
}

interface ActiveDownload {
  id: string
  percent: number
  controller: AbortController
}

function buildLocalState({
  lang,
  downloaded,
  inFlight,
  slow,
  locale,
  storage,
}: {
  lang: string
  downloaded: readonly FolioVoice[]
  inFlight: ActiveDownload | null
  slow: boolean
  locale?: string
  storage: Storage | null
}): LocalState {
  const ready = new Set(downloaded.map((voice) => voice.id))
  const downloadedShared = new Set(
    downloaded.flatMap((voice) => voiceFiles(voice).flatMap((file) => (file.file.shared ? [file.url] : []))),
  )
  const stateOf = (id: string): LocalVoiceState['state'] => {
    if (ready.has(id)) return 'ready'
    return inFlight?.id === id ? 'downloading' : 'absent'
  }
  const downloadBytes = (folioVoice: FolioVoice): number => {
    const voiceBytes = voiceFiles(folioVoice)
      .filter(({ file, url }) => !(file.shared && downloadedShared.has(url)))
      .reduce((sum, { file }) => sum + file.bytes, 0)
    return voiceBytes + (downloaded.length > 0 ? 0 : ENGINE_BYTES)
  }
  const folioVoices = folioVoicesFor(lang, locale)
  const voices = folioVoices.map(
    (folioVoice): LocalVoiceState => ({
      id: folioVoice.id,
      engine: folioVoice.engine,
      voice: folioVoiceLike(folioVoice),
      state: stateOf(folioVoice.id),
      percent: inFlight?.id === folioVoice.id ? inFlight.percent : 0,
      bytes: downloadBytes(folioVoice),
    }),
  )
  const freed = filesFreedBy(
    folioVoices.filter((voice) => ready.has(voice.id)),
    downloaded,
  )
  const removable = freed.reduce((sum, { file }) => sum + file.bytes, 0)
  const offer =
    voices.length > 0 && voices.every((voice) => voice.state !== 'ready') && !inFlight && !offerDismissed(storage)
  return { voices, offer, slow, removable }
}

/** The Folio voices on the device: which are downloaded, the one downloading, and the offer to download one. */
export function createFolioDownloads(deps: FolioDownloadsDeps): FolioDownloads {
  let downloaded: readonly FolioVoice[] = []
  let refreshes = 0
  let inFlight: ActiveDownload | null = null
  let slow = false

  const refresh = async () => {
    const mine = ++refreshes
    const found = await deps.voiceStore.downloaded().catch((): FolioVoice[] => [])
    if (mine === refreshes) downloaded = found
    return found
  }

  const local = (lang: string): LocalState =>
    buildLocalState({ lang, downloaded, inFlight, slow, locale: deps.locale, storage: deps.storage })

  return {
    refresh,
    local,
    download: async (id, lang) => {
      const voice = folioVoicesFor(lang, deps.locale).find((v) => v.id === id)
      const localVoice = local(lang).voices.find((v) => v.id === id)
      if (!voice || !localVoice || localVoice.state !== 'absent' || inFlight) return null
      const mine = { id, percent: 0, controller: new AbortController() }
      inFlight = mine
      deps.onChange()
      const outcome = await deps.voiceStore.download(
        voice,
        (percent) => {
          if (inFlight !== mine || percent === mine.percent) return
          mine.percent = percent
          deps.onChange()
        },
        mine.controller.signal,
      )
      inFlight = null
      await refresh()
      return { voice, outcome, bytes: localVoice.bytes }
    },
    cancel: () => inFlight?.controller.abort(),
    remove: async (lang) => {
      const voices = folioVoicesFor(lang, deps.locale)
      await deps.voiceStore.remove(voices).catch(() => {})
      await refresh()
      return voices
    },
    dismissOffer: () => {
      dismissOffer(deps.storage)
      deps.onChange()
    },
    noteSlow: () => {
      slow = true
      deps.onChange()
    },
  }
}
