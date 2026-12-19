import type { I18n } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { byteSize } from '~/client/lib/byte-size'
import { formatCount } from '~/shared/i18n/intl-format'
import { listAudioCopies, removeAudioCopy } from './audio-store'
import { defaultStorageManager } from './download'
import { listRepoCopies, removeRepoCopy } from './repo-store'
import { listDownloads, type OfflineEnv, offlineEnv, removeDownload } from './store'

export type DeviceDownloadKind = 'book' | 'repository' | 'audiobook'

/** One download kept in this browser, whatever its kind, as the account page lists it. */
export interface DeviceDownload {
  kind: DeviceDownloadKind
  /** The book's slug, or the repository's or audiobook's id: what removing it takes. */
  id: string
  title: string
  bytes: number
  savedAt: number
}

/** Every book, repository and audiobook downloaded to this browser, newest first. */
export async function listDeviceDownloads(env: OfflineEnv = offlineEnv()): Promise<DeviceDownload[]> {
  const [books, repos, audiobooks] = await Promise.all([listDownloads(env), listRepoCopies(env), listAudioCopies(env)])
  return [
    ...books.map((book) => ({
      kind: 'book' as const,
      id: book.slug,
      title: book.title,
      bytes: book.bytes,
      savedAt: book.savedAt,
    })),
    ...repos.map((repo) => ({
      kind: 'repository' as const,
      id: repo.id,
      title: `${repo.owner}/${repo.name}`,
      bytes: repo.bytes,
      savedAt: repo.savedAt,
    })),
    ...audiobooks.map((audiobook) => ({
      kind: 'audiobook' as const,
      id: audiobook.id,
      title: audiobook.title,
      bytes: audiobook.bytes,
      savedAt: audiobook.savedAt,
    })),
  ].sort((a, b) => b.savedAt - a.savedAt)
}

const REMOVERS: Record<DeviceDownloadKind, (id: string, env: OfflineEnv) => Promise<void>> = {
  book: removeDownload,
  repository: removeRepoCopy,
  audiobook: removeAudioCopy,
}

/** Removes one download from this browser, as its own page's Remove button would. */
export function removeDeviceDownload(
  download: Pick<DeviceDownload, 'kind' | 'id'>,
  env: OfflineEnv = offlineEnv(),
): Promise<void> {
  return REMOVERS[download.kind](download.id, env)
}

export interface StorageUse {
  quota: number
  usage: number
}

/** How much this browser lets the site keep and how much it keeps now, or null where it gives no allowance. */
export async function storageUse(
  manager: Pick<StorageManager, 'estimate'> | null = defaultStorageManager(),
): Promise<StorageUse | null> {
  try {
    const estimate = await manager?.estimate()
    if (estimate?.quota === undefined) return null
    return { quota: estimate.quota, usage: estimate.usage ?? 0 }
  } catch {
    return null
  }
}

/** How many downloads there are and their size in all, in the page's language. */
export function totalText(downloads: readonly DeviceDownload[], i18n: I18n): string {
  const size = byteSize(
    i18n,
    downloads.reduce((sum, download) => sum + download.bytes, 0),
  )
  const count = formatCount(i18n.locale, downloads.length)
  return i18n._(
    msg`${plural(downloads.length, { one: `${count} download, ${size} in all`, other: `${count} downloads, ${size} in all` })}`,
  )
}

/** How much this browser lets Folio keep, and how much it keeps, in the page's language. */
export function allowanceText({ quota, usage }: StorageUse, i18n: I18n): string {
  const allowed = byteSize(i18n, quota)
  const used = byteSize(i18n, usage)
  return i18n._(msg`This browser lets Folio use about ${allowed}; ${used} is in use.`)
}
