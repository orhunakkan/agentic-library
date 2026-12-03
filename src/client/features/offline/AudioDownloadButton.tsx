import { useLoaderData } from '@tanstack/react-router'
import { ArrowDownToLine, CircleCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useToast } from '~/client/components/Toast'
import { useInstall } from '~/client/features/install/use-install'
import type { PrivateAudiobookPage } from '~/shared/content/private-book'
import { formatBytes } from '~/shared/lib/format-bytes'
import { LARGE_AUDIO_BYTES } from './audio-download'
import { SECONDARY, TEXT_BUTTON } from './DownloadButton'
import { defaultStorageManager } from './download'
import { useAudioDownload } from './use-audio-download'

type Focus = 'cancel' | 'remove' | 'download' | 'confirm'

/** The room this browser lets Folio use and hasn't, from its estimate; null when it gives none. */
async function freeRoom(): Promise<number | null> {
  try {
    const estimate = await defaultStorageManager()?.estimate()
    if (estimate?.quota === undefined) return null
    return Math.max(0, estimate.quota - (estimate.usage ?? 0))
  } catch {
    return null
  }
}

/**
 * Downloads one of the reader's audiobooks to this browser, to listen to with no connection. It always says how big
 * the download is, and asks first from `LARGE_AUDIO_BYTES`. Hidden where the browser can't keep the files.
 */
export function AudioDownloadButton({ page, offline = false }: { page: PrivateAudiobookPage; offline?: boolean }) {
  const nav = useLoaderData({ from: '__root__' })
  const { state, download, cancel, remove } = useAudioDownload(page, nav)
  const { offer } = useInstall()
  const toast = useToast()
  const [confirming, setConfirming] = useState(false)
  const [room, setRoom] = useState<number | null>(null)
  const focusNext = useRef<Focus | null>(null)
  const refs = {
    download: useRef<HTMLButtonElement>(null),
    confirm: useRef<HTMLButtonElement>(null),
    cancel: useRef<HTMLButtonElement>(null),
    remove: useRef<HTMLButtonElement>(null),
  }

  useEffect(() => {
    const target = focusNext.current
    const el = target && refs[target].current
    if (!el) return
    focusNext.current = null
    el.focus()
  })

  /** Offline the page opened from the copy, so it is downloaded; removing it waits for a connection to check with. */
  if (offline) return <Downloaded bytes={page.audioBytes} />
  if (state.kind === 'unavailable') return null

  const size = formatBytes(page.audioBytes)

  const start = async () => {
    setConfirming(false)
    focusNext.current = 'cancel'
    const outcome = await download()
    focusNext.current = outcome?.result === 'ok' ? 'remove' : 'download'
    if (outcome?.result === 'ok') toast('Downloaded for offline listening.')
    else if (outcome?.result === 'no_room')
      toast(`There isn’t room on this device for this audiobook (${formatBytes(outcome.bytes)}).`)
    else if (outcome?.result === 'failed')
      toast('Couldn’t download this audiobook. Check your connection and try again.')
  }

  const ask = () => {
    if (page.audioBytes < LARGE_AUDIO_BYTES) return void start()
    focusNext.current = 'confirm'
    setConfirming(true)
    void freeRoom().then(setRoom)
  }

  if (state.kind === 'idle' && confirming)
    return (
      <div className="basis-full space-y-3 rounded-xl border border-line bg-surface p-4">
        <p className="text-[15px] font-semibold text-ink" data-testid="audio-download-confirm-text">
          This audiobook is {size}. Download it to this device?
        </p>
        {room !== null && (
          <p className="text-[14px] text-muted" data-testid="audio-download-room">
            This browser has about {formatBytes(room)} free.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-4">
          <button
            ref={refs.confirm}
            type="button"
            onClick={start}
            className={SECONDARY}
            data-testid="audio-download-confirm"
          >
            <ArrowDownToLine className="size-[18px]" aria-hidden />
            Download
          </button>
          <button
            type="button"
            onClick={() => {
              focusNext.current = 'download'
              setConfirming(false)
            }}
            className={TEXT_BUTTON}
            data-testid="audio-download-dismiss"
          >
            Cancel
          </button>
        </div>
      </div>
    )

  if (state.kind === 'idle')
    return (
      <button
        ref={refs.download}
        type="button"
        onClick={ask}
        className={SECONDARY}
        data-testid="audio-download-offline"
      >
        <ArrowDownToLine className="size-[18px]" aria-hidden />
        Download for offline · {size}
      </button>
    )

  if (state.kind === 'downloading')
    return (
      <div className="inline-flex h-12 items-center gap-3 rounded-xl border border-line bg-surface px-4">
        <span className="text-[14.5px] font-semibold text-ink tabular-nums" data-testid="audio-download-progress">
          Downloading… {state.percent}%
        </span>
        <progress
          value={state.percent}
          max={100}
          aria-label={`Downloading ${page.title}`}
          className="h-1.5 w-20 overflow-hidden rounded-full accent-accent"
        />
        <button
          ref={refs.cancel}
          type="button"
          onClick={cancel}
          className={TEXT_BUTTON}
          data-testid="audio-download-cancel"
        >
          Cancel
        </button>
      </div>
    )

  return (
    <>
      <div className="inline-flex h-12 items-center gap-4">
        <Downloaded bytes={state.bytes} />
        <button
          ref={refs.remove}
          type="button"
          onClick={async () => {
            focusNext.current = 'download'
            await remove()
            toast('Download removed.')
          }}
          className={TEXT_BUTTON}
          data-testid="audio-download-remove"
        >
          Remove download
        </button>
      </div>
      <div className="basis-full space-y-1 text-[14px] text-muted">
        <p data-testid="audio-download-private-note">Removed when you sign out.</p>
        {offer === 'ios' && (
          <p data-testid="audio-download-safari-note">
            Safari may remove downloads after 7 days without a visit. Add Folio to your Home Screen to keep them.
          </p>
        )}
      </div>
    </>
  )
}

function Downloaded({ bytes }: { bytes: number }) {
  return (
    <span
      className="inline-flex h-12 items-center gap-2 text-[15px] font-semibold text-ink"
      data-testid="audio-download-done"
    >
      <CircleCheck className="size-[18px] text-accent" aria-hidden />
      Downloaded · {formatBytes(bytes)}
    </span>
  )
}
