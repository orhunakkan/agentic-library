import { privateBookHref } from '~/shared/content/book-slug'
import { onAudioCopiesChanged } from './audio-changes'
import { audioFile, listAudioCopies, mayOpenAudio, readAudioCopy } from './audio-store'
import { type OfflineEnv, offlineEnv } from './store'

/** Each downloaded file's address, as its chapters name it, and the object URL of the file on this device. */
let sources = new Map<string, string>()

/** The last run of `prepareAudioSources`, which the next one waits for, so two never write the map at once. */
let running: Promise<void> = Promise.resolve()

const bookPrefix = (id: string) => `${privateBookHref(id)}/audio/`

async function mapCopies(env: OfflineEnv): Promise<void> {
  const next = new Map<string, string>()
  for (const summary of await listAudioCopies(env)) {
    const copy = mayOpenAudio(summary.id, env) ? await readAudioCopy(summary.id, env) : null
    for (const { n } of copy?.files ?? []) {
      const url = `${bookPrefix(summary.id)}${n}`
      const known = sources.get(url)
      const file = known ? null : await audioFile(summary.id, n, env)
      const source = known ?? (file && URL.createObjectURL(file))
      if (source) next.set(url, source)
    }
  }
  for (const [url, source] of sources) if (next.get(url) !== source) URL.revokeObjectURL(source)
  sources = next
}

/**
 * Maps each file of the audiobooks downloaded here, that may still open, to an object URL of the file on this
 * device, and revokes the URLs of copies that are gone. The player calls it once it mounts and after every download
 * or removal.
 */
export function prepareAudioSources(env: OfflineEnv = offlineEnv()): Promise<void> {
  running = running.then(() => mapCopies(env)).catch(() => {})
  return running
}

/**
 * Where the player plays a file from: its object URL when it is downloaded here, or else its own address. It answers
 * at once, with no await, so `play()` still runs inside the tap that asked for it: iOS refuses one after an await.
 */
export const audioSource = (url: string): string => sources.get(url) ?? url

/** Revokes audiobook `id`'s object URLs, so its files play from the network again. */
export function forgetAudioSources(id: string): void {
  for (const [url, source] of sources)
    if (url.startsWith(bookPrefix(id))) {
      URL.revokeObjectURL(source)
      sources.delete(url)
    }
}

/**
 * Keeps the map in step with the downloaded audiobooks. Before a copy goes, `onRemoving` is told, so what plays from
 * its files can stop, and its URLs are revoked. Once a copy is saved, or has gone, the map is made again: not before
 * it has gone, when it could still map the files about to go. Answers the function that stops following.
 */
export function followAudioCopies(onRemoving: (id: string) => void, env: OfflineEnv = offlineEnv()): () => void {
  return onAudioCopiesChanged(({ kind, id }) => {
    if (kind !== 'removing') {
      void prepareAudioSources(env)
      return
    }
    onRemoving(id)
    forgetAudioSources(id)
  })
}
