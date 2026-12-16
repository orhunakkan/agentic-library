import { useLingui } from '@lingui/react/macro'
import { ArrowLeft, Paperclip, X } from 'lucide-react'
import type { ReactNode, Ref } from 'react'

const HEADER_BUTTON =
  'grid size-11 shrink-0 place-items-center rounded-full transition hover:bg-r-line/60 eink:hover:bg-transparent'

/** Closes the reader's handwritten notes panel, from its list or from what is open in it. */
export function ClosePanelButton({ onClose }: { onClose: () => void }) {
  const { t } = useLingui()
  return (
    <button
      type="button"
      onClick={onClose}
      aria-label={t`Close handwritten notes`}
      className={HEADER_BUTTON}
      data-testid="notes-panel-close"
    >
      <X className="size-5" aria-hidden />
    </button>
  )
}

/** The bar above what is open in the notes panel: the way back to the list, its title, anything more, and Close. */
export function PanelHeader({
  title,
  headingRef,
  onBack,
  onClose,
  children,
}: {
  title: string
  /** Takes the heading, which can then be focused, so a screen reader says what opened. */
  headingRef?: Ref<HTMLHeadingElement>
  onBack: () => void
  onClose: () => void
  children?: ReactNode
}) {
  const { t } = useLingui()
  return (
    <div className="flex items-center gap-1 border-b border-r-line py-2 pr-2 pl-2">
      <button
        type="button"
        onClick={onBack}
        aria-label={t`Back to notes`}
        className={HEADER_BUTTON}
        data-testid="notes-panel-back"
      >
        <ArrowLeft className="size-5" aria-hidden />
      </button>
      <h2
        ref={headingRef}
        tabIndex={headingRef ? -1 : undefined}
        className="min-w-0 flex-1 truncate font-display text-[16px] font-semibold outline-none"
      >
        {title}
      </h2>
      {children}
      <ClosePanelButton onClose={onClose} />
    </div>
  )
}

/** Opens the reader's notes to attach one of them, from the list or in place of a new note. */
export function AttachButton({ onClick, ref }: { onClick: () => void; ref?: Ref<HTMLButtonElement> }) {
  const { t } = useLingui()
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      className="inline-flex min-h-11 items-center gap-2 rounded-full border border-r-line px-4 text-[14px] font-medium transition hover:border-r-accent/50"
      data-testid="notes-panel-attach"
    >
      <Paperclip className="size-4" aria-hidden />
      {t`Attach a note you have`}
    </button>
  )
}
