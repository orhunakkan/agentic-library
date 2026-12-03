import { vi } from 'vitest'
import type { DownloadOutcome, VoiceStore } from '~/client/features/read-aloud/piper/voice-store'
import { FOLIO_VOICES } from '~/shared/read-aloud/folio-voices'

/** A Folio voice download in flight, which the test moves on and ends. */
export interface FakeDownload {
  id: string
  progress: (percent: number) => void
  signal?: AbortSignal
  finish: (outcome: DownloadOutcome) => void
}

/**
 * A Folio voice store with no Cache Storage behind it: the voices with the ids in `downloaded` are on the device, and
 * each download waits for the test to move it on and end it, or for its signal to cancel it.
 */
export function fakeVoiceStore(downloaded: string[] = []): { voiceStore: VoiceStore; downloads: FakeDownload[] } {
  const onDevice = new Set(downloaded)
  const downloads: FakeDownload[] = []
  const voiceStore: VoiceStore = {
    status: async (voice) => (onDevice.has(voice.id) ? 'ready' : 'absent'),
    downloaded: async () => FOLIO_VOICES.filter((v) => onDevice.has(v.id)),
    download: (voice, onProgress, signal) =>
      new Promise((resolve) => {
        downloads.push({
          id: voice.id,
          progress: onProgress,
          signal,
          finish: (outcome) => {
            if (outcome === 'ok') onDevice.add(voice.id)
            resolve(outcome)
          },
        })
        signal?.addEventListener('abort', () => resolve('cancelled'))
      }),
    remove: vi.fn(async (gone) => {
      for (const voice of gone) onDevice.delete(voice.id)
    }),
    ensureEngine: vi.fn(async () => {}),
    engineUrls: () => [],
  }
  return { voiceStore, downloads }
}
