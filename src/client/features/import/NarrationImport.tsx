import { Notice } from '~/client/features/account/ui'
import { formatDuration } from '~/client/lib/format'
import { fileSize } from '~/shared/content/private-book'
import type { EpubOverlay } from '~/shared/import/epub'
import { type NarrationCheck, type NarrationProgress, narrationText } from './overlay-import'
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
  const { overlay, check, keep } = narration
  return (
    <section aria-labelledby="import-overlay-title" className="grid gap-2 rounded-xl border border-line p-4">
      <h4 id="import-overlay-title" className="text-[14px] font-medium text-ink">
        Narration
      </h4>
      {check ? (
        <p className="text-[14px] leading-relaxed text-muted" data-testid="import-overlay">
          {narrationText(overlay.durationMs, check)}
        </p>
      ) : (
        <StatusLine testId="import-overlay-checking">
          Narrated: {formatDuration(overlay.durationMs)}. Checking its audio…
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
          Import the narration too
        </label>
      )}
    </section>
  )
}

function progressText(progress: NarrationProgress): string {
  switch (progress.step) {
    case 'reading':
      return `Reading the narration… ${progress.done.toLocaleString('en-GB')} of ${progress.total.toLocaleString('en-GB')} files`
    case 'uploading':
      return `Uploading the narration… ${fileSize(progress.sent)} of ${fileSize(progress.total)}`
    case 'checking':
      return 'Checking the narration…'
    case 'placing':
      return 'Finding each narrated sentence in the book…'
  }
}

/** What importing the narration is busy with, once the book itself is saved. */
export function NarrationStatus({ progress }: { progress: NarrationProgress }) {
  return (
    <div className="grid gap-3 rounded-xl border border-line bg-surface p-4">
      <p className="text-[14px] text-muted">The book is saved. Its narration is being imported as an audiobook.</p>
      <StatusLine testId="import-narration-status">{progressText(progress)}</StatusLine>
      {progress.step === 'uploading' && (
        <progress
          aria-label="Uploading the narration"
          aria-valuetext={`${fileSize(progress.sent)} of ${fileSize(progress.total)}`}
          max={progress.total || 1}
          value={progress.sent}
          className="h-2 w-full overflow-hidden rounded-full accent-accent"
        />
      )}
    </div>
  )
}

/** The book was saved, but its narration wasn't: why, and the way to the book. */
export function NarrationFailed({ ebookId, reason }: { ebookId: string; reason: string }) {
  return (
    <div className="grid justify-items-start gap-3">
      <Notice kind="error" data-testid="import-narration-failed">
        The book was imported, but its narration wasn’t. {reason} Import the file again to try once more.
      </Notice>
      <a
        href={`/account/books/${encodeURIComponent(ebookId)}?status=imported`}
        className="inline-flex h-11 items-center rounded-xl bg-accent-fill px-5 text-[15px] font-semibold text-on-accent hover:brightness-105 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:outline-none"
        data-testid="import-narration-book"
      >
        Open the book
      </a>
    </div>
  )
}
