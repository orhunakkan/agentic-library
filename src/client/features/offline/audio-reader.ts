import type { PrivateAudiobookPage } from '~/shared/content/private-book'
import { mayOpenAudio, readAudioCopy, removeAudioCopy } from './audio-store'
import { type OfflineEnv, offlineEnv } from './store'

export class AudioOfflineMissing extends Error {
  name = 'AudioOfflineMissing'
  constructor(readonly id: string) {
    super(`Audiobook ${id} is not downloaded on this device`)
  }
}

export const isAudioOfflineMissing = (error: unknown): error is AudioOfflineMissing =>
  error instanceof Error && error.name === 'AudioOfflineMissing'

/** The audiobook page offline: the page the copy kept, with no rating or reading status, since both need the server. */
export interface OfflineAudiobookPage {
  format: 'audio'
  page: PrivateAudiobookPage
  rating: { state: 'hidden' }
  status: { state: 'hidden' }
  /** The journal needs the server, so a downloaded audiobook's page leaves it out. */
  journal: { state: 'hidden' }
  /** Answering a match needs the server, so none is shown. */
  offer: null
  offline: true
}

/**
 * The audiobook's page from this device's copy, as the server would answer it online. A copy the server hasn't
 * confirmed within the check window is deleted rather than opened.
 */
export async function audiobookPageFromCopy(id: string, env: OfflineEnv = offlineEnv()): Promise<OfflineAudiobookPage> {
  const copy = await readAudioCopy(id, env)
  if (!copy) throw new AudioOfflineMissing(id)
  if (!mayOpenAudio(id, env)) {
    await removeAudioCopy(id, env)
    throw new AudioOfflineMissing(id)
  }
  return {
    format: 'audio',
    page: copy.page,
    rating: { state: 'hidden' },
    status: { state: 'hidden' },
    journal: { state: 'hidden' },
    offer: null,
    offline: true,
  }
}
