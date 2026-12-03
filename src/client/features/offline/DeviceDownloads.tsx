import { BookOpen, FolderGit2, Headphones, type LucideIcon } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useToast } from '~/client/components/Toast'
import { mutedText, Section } from '~/client/features/account/ui'
import { formatBytes } from '~/shared/lib/format-bytes'
import { TEXT_BUTTON } from './DownloadButton'
import {
  allowanceText,
  type DeviceDownload,
  type DeviceDownloadKind,
  listDeviceDownloads,
  removeDeviceDownload,
  type StorageUse,
  storageUse,
  totalText,
} from './device-downloads'

const KINDS: Record<DeviceDownloadKind, { label: string; icon: LucideIcon }> = {
  book: { label: 'Book', icon: BookOpen },
  repository: { label: 'Repository', icon: FolderGit2 },
  audiobook: { label: 'Audiobook', icon: Headphones },
}

const keyOf = (download: DeviceDownload) => `${download.kind}:${download.id}`

/**
 * What this browser keeps for reading and listening offline: each download with a Remove button, their total, and the
 * browser's allowance where it gives one. Nothing at all where there are no downloads. The lists load in an effect, so
 * the server's render and the first in the browser are both empty, and hydration matches.
 */
export function DeviceDownloads() {
  const [downloads, setDownloads] = useState<DeviceDownload[]>([])
  const [use, setUse] = useState<StorageUse | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const focusNext = useRef<string | null>(null)
  const list = useRef<HTMLUListElement>(null)
  const toast = useToast()

  const load = useCallback(async () => {
    const [kept, used] = await Promise.all([listDeviceDownloads(), storageUse()])
    setDownloads(kept)
    setUse(used)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const key = focusNext.current
    if (!key) return
    focusNext.current = null
    list.current?.querySelector<HTMLButtonElement>(`[data-key="${CSS.escape(key)}"]`)?.focus()
  })

  if (downloads.length === 0) return null

  const remove = async (download: DeviceDownload, index: number) => {
    const next = downloads[index + 1] ?? downloads[index - 1]
    setRemoving(keyOf(download))
    try {
      await removeDeviceDownload(download)
      toast('Download removed.')
    } finally {
      focusNext.current = next ? keyOf(next) : null
      setRemoving(null)
      await load()
    }
  }

  return (
    <div data-testid="device-downloads">
      <Section id="device" title="On this device">
        <p className={mutedText}>
          What this browser keeps for reading and listening offline. Removing a download here frees its space; the book,
          repository or audiobook stays in your account.
        </p>
        <ul ref={list} className="mt-5 divide-y divide-line">
          {downloads.map((download, index) => {
            const { label, icon: Icon } = KINDS[download.kind]
            const key = keyOf(download)
            return (
              <li key={key} data-testid="device-download" className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                <Icon className="size-5 shrink-0 text-subtle" aria-hidden />
                <div className="min-w-0 flex-1 text-[14.5px]">
                  <p className="text-[11px] font-bold tracking-[0.08em] text-muted uppercase">{label}</p>
                  <p className="font-medium break-words text-ink">{download.title}</p>
                  <p className="text-muted">{formatBytes(download.bytes)}</p>
                </div>
                <button
                  type="button"
                  data-key={key}
                  aria-label={`Remove ${download.title}`}
                  disabled={removing !== null}
                  onClick={() => void remove(download, index)}
                  className={`${TEXT_BUTTON} shrink-0 disabled:opacity-50`}
                >
                  Remove
                </button>
              </li>
            )
          })}
        </ul>
        <p className="mt-5 text-[14.5px] font-medium text-ink" data-testid="device-downloads-total">
          {totalText(downloads)}
        </p>
        {use && (
          <p className="mt-1 text-[13.5px] text-muted" data-testid="device-downloads-allowance">
            {allowanceText(use)}
          </p>
        )}
      </Section>
    </div>
  )
}
