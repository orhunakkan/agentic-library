import { dismissOffer, offerDismissed } from '~/client/features/read-aloud/position-store'
import { folioVoiceLike, type VoiceLike } from '~/client/features/read-aloud/voices'
import { ENGINE_BYTES, type FolioVoice, folioVoicesFor, voiceFiles } from '~/shared/read-aloud/folio-voices'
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

/** The Folio voices on the device: which are downloaded, the one downloading, and the offer to download one. */
export function createFolioDownloads(deps: FolioDownloadsDeps): FolioDownloads {
  let downloaded: readonly FolioVoice[] = []
  let refreshes = 0
  let inFlight: { id: string; percent: number; controller: AbortController } | null = null
  let slow = false

  const refresh = async () => {
    const mine = ++refreshes
    const found = await deps.voiceStore.downloaded().catch((): FolioVoice[] => [])
    if (mine === refreshes) downloaded = found
    return found
  }

  const local = (lang: string): LocalState => {
    const ready = new Set(downloaded.map((v) => v.id))
    const downloadedShared = new Set(
      downloaded.flatMap((v) => voiceFiles(v).flatMap((f) => (f.file.shared ? [f.url] : []))),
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
    const folioVoices = folioVoicesFor(lang, deps.locale)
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
    const removingIds = new Set(folioVoices.filter((v) => ready.has(v.id)).map((v) => v.id))
    const keptUrls = new Set(
      downloaded.filter((v) => !removingIds.has(v.id)).flatMap((v) => voiceFiles(v).map((f) => f.url)),
    )
    const removableFiles = new Map<string, number>()
    for (const v of folioVoices) {
      if (!ready.has(v.id)) continue
      for (const { file, url } of voiceFiles(v)) if (!keptUrls.has(url)) removableFiles.set(url, file.bytes)
    }
    const removable = [...removableFiles.values()].reduce((n, bytes) => n + bytes, 0)
    const offer =
      voices.length > 0 && voices.every((v) => v.state !== 'ready') && !inFlight && !offerDismissed(deps.storage)
    return { voices, offer, slow, removable }
  }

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
