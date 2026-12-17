import { Drawer } from '@base-ui/react/drawer'
import { useLingui } from '@lingui/react/macro'
import { X } from 'lucide-react'
import { cn } from '~/client/lib/cn'
import type { TextDirection } from '~/shared/content/direction'
import type { Footnote, Tone } from '~/shared/content/schema'
import { FootnoteBody } from './PagedContent'

export function BottomSheet({
  open,
  onOpenChange,
  tone,
  className,
  children,
  initialFocus,
  finalFocus,
  chrome = false,
  label,
  'data-testid': testId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  tone: Tone
  className: string
  children: React.ReactNode
  initialFocus?: React.RefObject<HTMLElement | null>
  finalFocus?: () => HTMLElement | boolean | null
  chrome?: boolean
  /** The sheet's name while nothing in it is its `Drawer.Title`, which names it otherwise. */
  label?: string
  'data-testid': string
}) {
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.Portal>
        <Drawer.Backdrop className="fixed inset-0 z-[70] bg-black/25 transition-opacity duration-300 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Drawer.Viewport className="fixed inset-x-0 bottom-0 z-[71] flex justify-center">
          <Drawer.Popup
            data-tone={tone}
            data-chrome={chrome || undefined}
            aria-label={label}
            data-testid={testId}
            initialFocus={initialFocus}
            finalFocus={finalFocus}
            className={cn(
              'w-full rounded-t-2xl border border-b-0 border-r-line text-r-ink shadow-[0_-20px_60px_-20px_rgba(9,13,27,.4)] outline-none [transform:translateY(var(--drawer-swipe-movement-y))] transition-transform duration-300 ease-[cubic-bezier(.32,.72,0,1)] data-ending-style:[transform:translateY(100%)] data-starting-style:[transform:translateY(100%)]',
              className,
            )}
          >
            {children}
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  )
}

/** A printed book's footnote, or an imported book's note as the HTML the server rendered for it. */
export type OpenNote = { kind: 'paged'; footnote: Footnote } | { kind: 'html'; html: string }

export function FootnoteSheet({
  tone,
  lang,
  direction,
  note,
  onClose,
}: {
  tone: Tone
  /** The book's language and direction, which the sheet, being outside the page, doesn't take from it. */
  lang: string
  direction: TextDirection
  note?: OpenNote
  onClose: () => void
}) {
  const { t } = useLingui()
  return (
    <BottomSheet
      open={note !== undefined}
      onOpenChange={(open) => !open && onClose()}
      tone={tone}
      data-testid="reader-footnote-sheet"
      className="max-h-[40vh] max-w-[512px] overflow-y-auto bg-r-paper px-6 pt-3 pb-[calc(24px+env(safe-area-inset-bottom))]"
    >
      <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-r-line" aria-hidden />
      <div className="mb-2 flex items-center justify-between">
        <Drawer.Title className="eyebrow text-r-muted">{note?.kind === 'html' ? t`Note` : t`Footnote`}</Drawer.Title>
        <Drawer.Close
          data-testid="reader-footnote-close"
          aria-label={t`Close`}
          className="grid size-11 place-items-center rounded-full transition hover:bg-r-line eink:hover:bg-transparent eink:size-12"
        >
          <X className="size-5" />
        </Drawer.Close>
      </div>
      <Drawer.Content lang={lang} dir={direction} className="prose-reader text-[0.9em]">
        {note?.kind === 'html' ? (
          <div
            /* biome-ignore lint/security/noDangerouslySetInnerHtml: the note is the server's own rendering of typed blocks (renderRuns), as the page it came from is. */
            dangerouslySetInnerHTML={{ __html: note.html }}
          />
        ) : (
          note && <FootnoteBody footnote={note.footnote} />
        )}
      </Drawer.Content>
    </BottomSheet>
  )
}

/** What a sheet holding one of the reader's side panels takes. */
interface PanelSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Where focus goes as it closes: back where it was by default. */
  finalFocus?: () => HTMLElement | boolean | null
  tone: Tone
  children: React.ReactNode
}

/** The reader's handwritten notes on a phone, from the bottom of the screen. */
export function NotesSheet(props: PanelSheetProps) {
  const { t } = useLingui()
  return (
    <PanelSheet
      {...props}
      label={t`Handwritten notes`}
      testId="reader-notes-sheet"
      className="flex h-[70dvh] max-w-[640px] flex-col overflow-hidden bg-r-page"
    />
  )
}

export function AskSheet(props: PanelSheetProps) {
  return (
    <PanelSheet
      {...props}
      testId="reader-ask-sheet"
      className="flex h-[85dvh] max-w-[640px] flex-col overflow-hidden bg-r-page"
    />
  )
}

/** A side panel on a phone: a sheet from the bottom of the screen, with a handle above the panel. */
function PanelSheet({
  open,
  onOpenChange,
  tone,
  children,
  testId,
  label,
  className,
  finalFocus,
}: PanelSheetProps & { testId: string; label?: string; className: string }) {
  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      tone={tone}
      label={label}
      finalFocus={finalFocus}
      data-testid={testId}
      className={className}
    >
      <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-r-line" aria-hidden />
      <div className="min-h-0 flex-1">{children}</div>
    </BottomSheet>
  )
}
