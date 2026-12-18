import type { RepoFile, RepoView } from '~/shared/github-repos/contract'
import type { RepoOfflineFolder } from '~/shared/github-repos/offline'
import {
  decodeRepoSummary,
  encodeRepoSummary,
  parseRepoCopy,
  parseRepoFile,
  REPO_COPY_VERSION,
  REPO_SUMMARY_HEADER,
  REPOS_CACHE,
  type RepoCopy,
  type RepoCopySummary,
  type RepoKey,
  repoCheckKey,
  repoCopyUrl,
  repoFileUrl,
  repoKeyOf,
  repoPictureUrl,
  summaryOf,
} from '~/shared/offline/repo'
import {
  afterRemoval,
  checkedLately,
  existingCache,
  forgetChecked,
  inBatches,
  type OfflineEnv,
  offlineEnv,
  parseCached,
  siteUrl,
  stampChecked,
} from './store'

/** How many pictures a download fetches at once; each is a view of GitHub on the server. */
const PICTURE_CONCURRENCY = 2

const reposCache = (env: OfflineEnv) => existingCache(env, REPOS_CACHE)

const pathnameOf = (request: Request) => new URL(request.url).pathname

const json = (body: string, headers: Record<string, string> = {}) =>
  new Response(body, { headers: { 'content-type': 'application/json', ...headers } })

export async function listRepoCopies(env: OfflineEnv = offlineEnv()): Promise<RepoCopySummary[]> {
  const cache = await reposCache(env)
  if (!cache) return []
  const copies: RepoCopySummary[] = []
  for (const request of await cache.keys()) {
    const key = repoKeyOf(pathnameOf(request))
    if (key?.kind !== 'copy') continue
    const summary = decodeRepoSummary((await cache.match(request))?.headers.get(REPO_SUMMARY_HEADER) ?? null)
    if (summary?.id === key.id) copies.push(summary)
  }
  return copies.sort((a, b) => b.savedAt - a.savedAt)
}

export async function readRepoCopy(id: string, env: OfflineEnv = offlineEnv()): Promise<RepoCopy | null> {
  const response = await (await reposCache(env))?.match(repoCopyUrl(id))
  const copy = await parseCached(response, parseRepoCopy)
  return copy?.id === id ? copy : null
}

/** One file of a copy, as the server rendered it, or null when the copy doesn't hold it. */
export async function readRepoFile(
  copy: Pick<RepoCopy, 'id' | 'commit'>,
  path: string,
  env: OfflineEnv = offlineEnv(),
): Promise<RepoFile | null> {
  const response = await (await reposCache(env))?.match(repoFileUrl(copy.id, copy.commit, path))
  const file = await parseCached(response, parseRepoFile)
  return file?.path === path ? file : null
}

/** Deletes every key of copy `id` that `drop` picks: its entry, or the files of one of its commits. */
async function removeKeys(cache: Cache, id: string, drop: (key: NonNullable<RepoKey>) => boolean) {
  for (const request of await cache.keys()) {
    const key = repoKeyOf(pathnameOf(request))
    if (key?.id === id && drop(key)) await cache.delete(request)
  }
}

export interface NewRepoCopy {
  id: string
  account: string
  repo: RepoView
  folders: RepoOfflineFolder[]
  /** Every file the batches must hold; the copy is saved only when each one is there. */
  files: readonly string[]
  /** True when the repository has more pictures than a download keeps, so it keeps none. */
  picturesSkipped?: boolean
}

export interface RepoPictures {
  paths: readonly string[]
  /** Fetches one picture from the raw route; a 404 skips it, any other failure fails the copy. */
  fetch: (path: string) => Promise<Response>
  onPicture?: () => void
}

/** Stores every rendered file from `batches` under `(id, commit)` and returns their serialized byte count. */
async function cacheRepoFiles(
  cache: Cache,
  id: string,
  commit: string,
  batches: AsyncIterable<readonly RepoFile[]>,
  signal?: AbortSignal,
): Promise<number> {
  let bytes = 0
  for await (const files of batches) {
    signal?.throwIfAborted()
    for (const file of files) {
      const body = JSON.stringify(file)
      bytes += body.length
      await cache.put(repoFileUrl(id, commit, file.path), json(body))
    }
  }
  return bytes
}

/** Fetches and caches each listed picture under `(id, commit)`, skipping 404s; returns total bytes and saved paths. */
async function cacheRepoPictures(
  cache: Cache,
  id: string,
  commit: string,
  pictures: RepoPictures | undefined,
  signal?: AbortSignal,
): Promise<{ bytes: number; saved: string[] }> {
  if (!pictures) return { bytes: 0, saved: [] }
  let bytes = 0
  const saved: string[] = []
  await inBatches(pictures.paths, PICTURE_CONCURRENCY, async (path) => {
    signal?.throwIfAborted()
    const response = await pictures.fetch(path)
    if (response.ok) {
      bytes += Number(response.headers.get('content-length')) || 0
      await cache.put(repoPictureUrl(id, commit, path), response)
      saved.push(path)
    } else if (response.status !== 404) throw new Error(`Picture ${path}: ${response.status}`)
    pictures.onPicture?.()
  })
  return { bytes, saved }
}

/** Confirms every path in `files` is cached under `(id, commit)`, throwing on the first missing path. */
async function assertAllFilesCached(cache: Cache, id: string, commit: string, files: readonly string[]): Promise<void> {
  const held = new Set((await cache.keys()).map(pathnameOf))
  const missing = files.find((path) => !held.has(siteUrl(repoFileUrl(id, commit, path)).pathname))
  if (missing !== undefined) throw new Error(`The copy is missing ${missing}`)
}

/**
 * Saves a copy from its batches of rendered files, writing the copy's entry last.
 *
 * The files go under the new commit's own prefix, so a copy already here keeps opening, whole, until the entry
 * switches to the new commit; only then are the old commit's files deleted. If a batch fails, `signal` aborts or
 * there's no room, only the new commit's files are deleted. A copy of the same commit is written over in place,
 * since its files are the same, and so is never deleted on a failure.
 */
export async function saveRepoCopy(
  copy: NewRepoCopy,
  batches: AsyncIterable<readonly RepoFile[]>,
  options: { signal?: AbortSignal; pictures?: RepoPictures } = {},
  env: OfflineEnv = offlineEnv(),
): Promise<RepoCopy> {
  if (!env.caches) throw new Error('Cache Storage is not available')
  const { signal, pictures } = options
  const { id, account, repo, folders } = copy
  const commit = repo.commit
  const cache = await env.caches.open(REPOS_CACHE)
  const current = await readRepoCopy(id, env)
  let copied: RepoCopy
  try {
    const fileBytes = await cacheRepoFiles(cache, id, commit, batches, signal)
    signal?.throwIfAborted()
    const { bytes: pictureBytes, saved } = await cacheRepoPictures(cache, id, commit, pictures, signal)
    signal?.throwIfAborted()
    await assertAllFilesCached(cache, id, commit, copy.files)
    const folderBytes = JSON.stringify(folders).length
    copied = {
      v: REPO_COPY_VERSION,
      id,
      account,
      repo,
      folders,
      commit,
      bytes: fileBytes + pictureBytes + folderBytes,
      savedAt: env.now(),
      pictures: saved.sort(),
      picturesSkipped: copy.picturesSkipped === true,
    }
    const summary = encodeRepoSummary(summaryOf(copied))
    await cache.put(repoCopyUrl(id), json(JSON.stringify(copied), { [REPO_SUMMARY_HEADER]: summary }))
  } catch (error) {
    if (current?.commit !== commit) await removeKeys(cache, id, (key) => key.kind === 'file' && key.commit === commit)
    if (!current) await afterRemoval(env)
    throw error
  }
  await removeKeys(cache, id, (key) => key.kind === 'file' && key.commit !== commit)
  stampChecked([repoCheckKey(id)], env)
  return copied
}

/** Whether copy `id` may open: the server confirmed it belongs to the signed-in account within the check window. */
export const mayOpenRepo = (id: string, env: OfflineEnv = offlineEnv()) => checkedLately(repoCheckKey(id), env)

export async function removeRepoCopy(id: string, env: OfflineEnv = offlineEnv()): Promise<void> {
  const cache = await reposCache(env)
  if (cache) await removeKeys(cache, id, () => true)
  forgetChecked([repoCheckKey(id)], env)
  await afterRemoval(env)
}

/** Whether a key in the repositories cache is no listed copy's: neither its entry nor a file of the commit it's at. */
function isOrphan(key: RepoKey, commits: ReadonlyMap<string, string>): boolean {
  if (!key) return true
  if (key.kind === 'copy') return !commits.has(key.id)
  return commits.get(key.id) !== key.commit
}

/** Deletes files no copy points to: a removed copy's, or a commit's that a closed tab left partway through an update. */
export async function sweepRepoOrphans(env: OfflineEnv = offlineEnv()): Promise<void> {
  const cache = await reposCache(env)
  if (cache) {
    const commits = new Map((await listRepoCopies(env)).map((c) => [c.id, c.commit]))
    for (const request of await cache.keys()) {
      if (isOrphan(repoKeyOf(pathnameOf(request)), commits)) await cache.delete(request)
    }
  }
  await afterRemoval(env)
}
