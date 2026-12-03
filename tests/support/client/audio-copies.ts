import { saveAudioCopy } from '~/client/features/offline/audio-store'
import { APP_CACHE_PREFIX, CHECKED_KEY } from '~/client/features/offline/store'
import type { PrivateAudiobookPage } from '~/shared/content/private-book'
import { AUDIO_CACHE, AUDIO_FOLDER, audioFileName } from '~/shared/offline/audio'

/**
 * Keeps `page`'s audiobook in Chromium's real OPFS and Cache Storage as a finished download leaves it, for `account`:
 * each file at its size, filled with zeros, then the entry, stamped as checked now.
 */
export async function keepAudioCopy(page: PrivateAudiobookPage, account = 'ada'): Promise<void> {
  const root = await navigator.storage.getDirectory()
  const audio = await root.getDirectoryHandle(AUDIO_FOLDER, { create: true })
  const folder = await audio.getDirectoryHandle(page.id, { create: true })
  for (const file of page.files) {
    const writable = await (await folder.getFileHandle(audioFileName(file), { create: true })).createWritable()
    await writable.write(new Uint8Array(file.bytes))
    await writable.close()
  }
  await saveAudioCopy({ id: page.id, account, page })
}

/** Deletes every downloaded audiobook, the audio cache, the app's files and the check stamps. */
export async function clearAudioCopies(): Promise<void> {
  for (const name of await caches.keys())
    if (name === AUDIO_CACHE || name.startsWith(APP_CACHE_PREFIX)) await caches.delete(name)
  await (await navigator.storage.getDirectory()).removeEntry(AUDIO_FOLDER, { recursive: true }).catch(() => {})
  localStorage.removeItem(CHECKED_KEY)
}

/** The folder audiobook `id`'s files are in, or null when there's none. */
export async function audioFolderOf(id: string): Promise<FileSystemDirectoryHandle | null> {
  const root = await navigator.storage.getDirectory()
  try {
    return await (await root.getDirectoryHandle(AUDIO_FOLDER)).getDirectoryHandle(id)
  } catch {
    return null
  }
}
