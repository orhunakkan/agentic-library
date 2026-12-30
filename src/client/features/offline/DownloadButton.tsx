import { Trans, useLingui } from '@lingui/react/macro'
import { useLoaderData } from '@tanstack/react-router'
import { ArrowDownToLine, CircleCheck } from 'lucide-react'
import { type RefObject, useEffect, useRef } from 'react'
import { useToast } from '~/client/components/Toast'
import { useInstall } from '~/client/features/install/use-install'
import { byteSize } from '~/client/lib/byte-size'
import { isPrivateBookSlug } from '~/shared/content/book-slug'
import { useDownload } from './use-download'

export const SECONDARY =
  'inline-flex h-12 items-center gap-2 rounded-xl border border-line bg-surface px-5 text-[15px] font-semibold text-ink transition hover:-translate-y-0.5 hover:bg-panel active:scale-[.98]'
export const TEXT_BUTTON =
  'rounded-md text-[14.5px] font-semibold text-ink underline decoration-line underline-offset-4 transition hover:decoration-current'

/**
 * Moves focus, after the next render, to the button `focusNext` names. A download's buttons replace each other as it
 * starts, ends or is removed, so without this focus would fall back to the page.
 */
export function useFocusNext<K extends string>(refs: Record<K, RefObject<HTMLButtonElement | null>>) {
  const focusNext = useRef<K | null>(null)
  useEffect(() => {
    const target = focusNext.current
    const button = target && refs[target].current
    if (!button) return
    focusNext.current = null
    button.focus()
  })
  return focusNext
}

export function DownloadProgress({
  percent,
  title,
  cancelRef,
  onCancel,
  testIdPrefix = 'download',
}: {
  percent: number
  title: string
  cancelRef: RefObject<HTMLButtonElement | null>
  onCancel: () => void
  testIdPrefix?: 'download' | 'audio-download'
}) {
  const { t } = useLingui()
  return (
    <div className="inline-flex h-12 items-center gap-3 rounded-xl border border-line bg-surface px-4">
      <span className="text-[14.5px] font-semibold text-ink tabular-nums" data-testid={`${testIdPrefix}-progress`}>
        <Trans>Downloading… {percent}%</Trans>
      </span>
      <progress
        value={percent}
        max={100}
        aria-label={t`Downloading ${title}`}
        className="h-1.5 w-20 overflow-hidden rounded-full accent-accent"
      />
      <button
        ref={cancelRef}
        type="button"
        onClick={onCancel}
        className={TEXT_BUTTON}
        data-testid={`${testIdPrefix}-cancel`}
      >
        <Trans>Cancel</Trans>
      </button>
    </div>
  )
}

export function DownloadedBadge({
  size,
  testIdPrefix = 'download',
}: {
  size: string
  testIdPrefix?: 'download' | 'audio-download'
}) {
  return (
    <span
      className="inline-flex h-12 items-center gap-2 text-[15px] font-semibold text-ink"
      data-testid={`${testIdPrefix}-done`}
    >
      <CircleCheck className="size-[18px] text-accent" aria-hidden />
      <Trans>Downloaded · {size}</Trans>
    </span>
  )
}

export function DownloadedControls({
  size,
  isPrivate,
  showSafariNote,
  removeRef,
  onRemove,
  testIdPrefix = 'download',
}: {
  size: string
  isPrivate: boolean
  showSafariNote: boolean
  removeRef: RefObject<HTMLButtonElement | null>
  onRemove: () => void
  testIdPrefix?: 'download' | 'audio-download'
}) {
  return (
    <>
      <div className="inline-flex h-12 items-center gap-4">
        <DownloadedBadge size={size} testIdPrefix={testIdPrefix} />
        <button
          ref={removeRef}
          type="button"
          onClick={onRemove}
          className={TEXT_BUTTON}
          data-testid={`${testIdPrefix}-remove`}
        >
          <Trans>Remove download</Trans>
        </button>
      </div>
      {(isPrivate || showSafariNote) && (
        <div className="basis-full space-y-1 text-[14px] text-muted">
          {isPrivate && (
            <p data-testid={`${testIdPrefix}-private-note`}>
              <Trans>Removed when you sign out.</Trans>
            </p>
          )}
          {showSafariNote && (
            <p data-testid={`${testIdPrefix}-safari-note`}>
              <Trans>
                Safari may remove downloads after 7 days without a visit. Add Folio to your Home Screen to keep them.
              </Trans>
            </p>
          )}
        </div>
      )}
    </>
  )
}

export function DownloadButton({ slug, title }: { slug: string; title: string }) {
  const nav = useLoaderData({ from: '__root__' })
  const { state, download, cancel, remove } = useDownload(slug, nav)
  const { offer } = useInstall()
  const toast = useToast()
  const { t, i18n } = useLingui()
  const refs = {
    download: useRef<HTMLButtonElement>(null),
    cancel: useRef<HTMLButtonElement>(null),
    remove: useRef<HTMLButtonElement>(null),
  }
  const focusNext = useFocusNext(refs)

  if (state.kind === 'unavailable') return null

  const start = async () => {
    focusNext.current = 'cancel'
    const outcome = await download()
    focusNext.current = outcome.result === 'ok' ? 'remove' : 'download'
    if (outcome.result === 'ok') toast(t`Downloaded for offline reading.`)
    else if (outcome.result === 'no_room') {
      const size = byteSize(i18n, outcome.bytes)
      toast(t`There isn’t room on this device for this book (${size}).`)
    } else if (outcome.result === 'failed') toast(t`Couldn’t download this book. Check your connection and try again.`)
  }

  if (state.kind === 'idle')
    return (
      <button ref={refs.download} type="button" onClick={start} className={SECONDARY} data-testid="download-offline">
        <ArrowDownToLine className="size-[18px]" aria-hidden />
        <Trans>Download for offline</Trans>
      </button>
    )

  if (state.kind === 'downloading')
    return <DownloadProgress percent={state.percent} title={title} cancelRef={refs.cancel} onCancel={cancel} />

  const size = byteSize(i18n, state.bytes)
  return (
    <DownloadedControls
      size={size}
      isPrivate={isPrivateBookSlug(slug)}
      showSafariNote={offer === 'ios'}
      removeRef={refs.remove}
      onRemove={async () => {
        focusNext.current = 'download'
        await remove()
        toast(t`Download removed.`)
      }}
    />
  )
}
