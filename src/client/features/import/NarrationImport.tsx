import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Notice } from '~/client/features/account/ui'
import { fileSizeMessage } from '~/client/features/book-details/book-facts'
import { byteSize } from '~/client/lib/byte-size'
import { intlLocale } from '~/shared/i18n/intl-locale'
import type { EpubOverlay } from '~/shared/import/epub'
import { countText } from './import-problems'
import { narrationLengthMessage } from './length-text'
import {
  type NarrationCheck,
  type NarrationProgress,
  type NarrationReason,
  narrationReason,
  narrationText,
} from './overlay-import'
import { StatusLine } from './StatusLine'

/** A narrated EPUB's narration in the review: the EPUB's overlay, whether it can be imported, and the reader's choice. */
export interface Narration {
  overlay: EpubOverlay
  /** Null while its audio is being checked. */
  check: NarrationCheck | null
  keep: boolean
}

/** Whether the narration is to be imported with the book. */
export const keepsNarration = (narration: Narration | undefined): narration is Narration =>
  narration?.check?.kind === 'ready' && narration.keep

/**
 * The review's note on a narrated EPUB: how long its narration is, and what becomes of it, with a box to leave it out
 * when it can be imported.
 */
export function NarrationNote({
  narration,
  disabled,
  onKeep,
}: {
  narration: Narration
  disabled: boolean
  onKeep: (keep: boolean) => void
}) {
  const { t, i18n } = useLingui()
  const { overlay, check, keep } = narration
  const length = t(narrationLengthMessage(overlay.durationMs))
  const size = (bytes: number) => byteSize(i18n, bytes)
  return (
    <section aria-labelledby="import-overlay-title" className="grid gap-2 rounded-xl border border-line p-4">
      <h4 id="import-overlay-title" className="text-[14px] font-medium text-ink">
        <Trans>Narration</Trans>
      </h4>
      {check ? (
        <p className="text-[14px] leading-relaxed text-muted" data-testid="import-overlay">
          {t(narrationText(length, check, t, size, i18n.locale))}
        </p>
      ) : (
        <StatusLine testId="import-overlay-checking">
          <Trans>Narrated: {length}. Checking its audio…</Trans>
        </StatusLine>
      )}
      {check?.kind === 'ready' && (
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px] text-ink">
          <input
            type="checkbox"
            checked={keep}
            disabled={disabled}
            onChange={(e) => onKeep(e.target.checked)}
            className="size-5 shrink-0 accent-[var(--color-accent-fill)]"
            data-testid="import-overlay-keep"
          />
          <Trans>Import the narration too</Trans>
        </label>
      )}
    </section>
  )
}

/** What importing the narration is busy with; `size` writes a number of bytes as the page does. */
function progressText(progress: NarrationProgress, locale: string, size: (bytes: number) => string): MessageDescriptor {
  switch (progress.step) {
    case 'reading': {
      const done = countText(progress.done, locale)
      const total = countText(progress.total, locale)
      return msg`Reading the narration… ${done} of ${total} files`
    }
    case 'uploading': {
      const sent = size(progress.sent)
      const total = size(progress.total)
      return msg`Uploading the narration… ${sent} of ${total}`
    }
    case 'checking':
      return msg`Checking the narration…`
    case 'placing':
      return msg`Finding each narrated sentence in the book…`
  }
}

/** What importing the narration is busy with, once the book itself is saved. */
export function NarrationStatus({ progress }: { progress: NarrationProgress }) {
  const { t, i18n } = useLingui()
  const size = (bytes: number) => t(fileSizeMessage(bytes, intlLocale(i18n.locale)))
  return (
    <div className="grid gap-3 rounded-xl border border-line bg-surface p-4">
      <p className="text-[14px] text-muted">
        <Trans>The book is saved. Its narration is being imported as an audiobook.</Trans>
      </p>
      <StatusLine testId="import-narration-status">{t(progressText(progress, i18n.locale, size))}</StatusLine>
      {progress.step === 'uploading' && (
        <UploadBar sent={size(progress.sent)} total={size(progress.total)} value={progress.sent} max={progress.total} />
      )}
    </div>
  )
}

/** The narration's upload as a bar, read out as how much of it has gone. */
function UploadBar({ sent, total, value, max }: { sent: string; total: string; value: number; max: number }) {
  const { t } = useLingui()
  return (
    <progress
      aria-label={t`Uploading the narration`}
      aria-valuetext={t`${sent} of ${total}`}
      max={max || 1}
      value={value}
      className="h-2 w-full overflow-hidden rounded-full accent-accent"
    />
  )
}

/** The book was saved, but its narration wasn't: why, and the way to the book. */
export function NarrationFailed({ ebookId, reason }: { ebookId: string; reason: NarrationReason }) {
  const { t, i18n } = useLingui()
  const why = t(narrationReason(reason, (bytes) => byteSize(i18n, bytes), i18n.locale))
  return (
    <div className="grid justify-items-start gap-3">
      <Notice kind="error" data-testid="import-narration-failed">
        <Trans>The book was imported, but its narration wasn’t. {why} Import the file again to try once more.</Trans>
      </Notice>
      <a
        href={`/account/books/${encodeURIComponent(ebookId)}?status=imported`}
        className="inline-flex h-11 items-center rounded-xl bg-accent-fill px-5 text-[15px] font-semibold text-on-accent hover:brightness-105 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:outline-none"
        data-testid="import-narration-book"
      >
        <Trans>Open the book</Trans>
      </a>
    </div>
  )
}
