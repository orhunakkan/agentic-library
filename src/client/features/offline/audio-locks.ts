/**
 * A download holds a Web Lock named after its audiobook while it writes. Sweeps and the clean-up after a removal, in
 * this tab or another, read the locks held, so they leave a download in progress alone: it has no entry until it ends.
 */
const PREFIX = 'folio-audio:'

/** The name of audiobook `id`'s download lock. */
export const audioLockName = (id: string) => `${PREFIX}${id}`

const webLocks = (): LockManager | null => globalThis.navigator?.locks ?? null

/** Runs `task` holding audiobook `id`'s download lock, where the browser has locks. */
export function holdingAudio<T>(id: string, task: () => Promise<T>): Promise<T> {
  const locks = webLocks()
  return locks ? locks.request(audioLockName(id), task) : task()
}

/** The ids of the audiobooks downloading now, in any tab. */
export async function audioDownloadsRunning(): Promise<Set<string>> {
  const held = (await webLocks()?.query())?.held ?? []
  return new Set(held.flatMap(({ name }) => (name?.startsWith(PREFIX) ? [name.slice(PREFIX.length)] : [])))
}
