import { Popover } from '@base-ui/react/popover'
import { Trans, useLingui } from '@lingui/react/macro'
import { Copy, ImageDown, Layers, Lightbulb, MessagesSquare, NotebookPen, PenLine, Tag, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { cn } from '~/client/lib/cn'
import type { Tone } from '~/shared/content/schema'
import { HIGHLIGHT_COLORS, type HighlightColor } from '~/shared/highlights/colors'
import { DEFAULT_STYLE, HIGHLIGHT_STYLES, type HighlightStyle } from '~/shared/highlights/styles'
import { COLOR_MESSAGES, STYLE_MESSAGES } from './color-names'
import type { HighlightItem } from './use-highlights'

export const SWATCH: Record<HighlightColor, string> = {
  yellow: 'bg-r-hl-yellow',
  green: 'bg-r-hl-green',
  blue: 'bg-r-hl-blue',
  pink: 'bg-r-hl-pink',
}

/** Sample text in each style and colour, as app.css draws it on the page. */
const SAMPLE: Record<HighlightStyle, Record<HighlightColor, string>> = {
  fill: {
    yellow: 'bg-r-hl-yellow/45',
    green: 'bg-r-hl-green/45',
    blue: 'bg-r-hl-blue/45',
    pink: 'bg-r-hl-pink/45',
  },
  underline: {
    yellow: 'underline decoration-r-hl-yellow-line',
    green: 'underline decoration-r-hl-green-line',
    blue: 'underline decoration-r-hl-blue-line',
    pink: 'underline decoration-r-hl-pink-line',
  },
  strikethrough: {
    yellow: 'line-through decoration-r-hl-yellow-line',
    green: 'line-through decoration-r-hl-green-line',
    blue: 'line-through decoration-r-hl-blue-line',
    pink: 'line-through decoration-r-hl-pink-line',
  },
}

/** A choice of colour or style: a 44px target, and on e-ink a pill with its name, inverted when chosen. */
const CHOICE =
  'relative grid size-11 place-items-center eink:h-12 eink:w-auto eink:rounded-full eink:border eink:border-r-ink eink:px-3 eink:has-[:checked]:bg-r-ink eink:has-[:checked]:text-r-paper eink:has-[:focus-visible]:outline-2 eink:has-[:focus-visible]:outline-offset-2 eink:has-[:focus-visible]:outline-r-ink'

/** What a choice shows, ringed when chosen; forced colours take the ring away, so the border says it there. */
const SHOWN =
  'border border-r-ink/20 transition peer-checked:ring-2 peer-checked:ring-r-ink peer-checked:ring-offset-2 peer-checked:ring-offset-r-paper peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-r-accent forced-colors:peer-checked:border-2 forced-colors:peer-checked:border-[Highlight] eink:hidden'

/**
 * A fill in forced colours, as app.css draws it on the page. It forces none of its own, as Chromium would put a block of
 * the page's colour behind the letters, so its border is given a system colour too.
 */
const FORCED_FILL =
  'forced-colors:border-[CanvasText] forced-colors:bg-[Mark] forced-colors:text-[MarkText] forced-colors:forced-color-adjust-none'

/** A choice's name: for screen readers, and on e-ink, where no colour shows, on the page. */
const NAME = 'sr-only eink:not-sr-only eink:text-[13px] eink:font-medium'

export function HighlightPopover({
  item,
  rect,
  tone,
  onClose,
  onColor,
  onStyle,
  onNote,
  onTags,
  drawnNote,
  onMakeCard,
  onAsk,
  onExplain,
  explainDisabled,
  onCopy,
  onShareImage,
  onDelete,
  onClosed,
}: {
  /**
   * What the popover reads of a highlight, so a repository highlight fits as a book highlight does. One still
   * `pending` has no id on the server yet, so no handwritten note can be attached to it.
   */
  item:
    | (Pick<HighlightItem, 'key' | 'color' | 'note'> &
        Partial<Pick<HighlightItem, 'pending' | 'style'>> & { tags?: readonly string[] })
    | null
  rect: DOMRect | null
  tone: Tone
  onClose: () => void
  onColor: (color: HighlightColor) => void
  /** Left out where every highlight is a fill: a repository's. */
  onStyle?: (style: HighlightStyle) => void
  onNote: () => void
  /** "Add tags", or "Edit tags" when it has some. Left out where highlights can't be tagged: a repository's. */
  onTags?: () => void
  /**
   * The handwritten note drawn from this highlight: "Draw a note" while it has none, "Open drawn note" once it has.
   * Left out where notes can't be drawn: offline and embedded. The typed note keeps "Add note" and "Edit note".
   */
  drawnNote?: { exists: boolean; onOpen: () => void }
  /** Left out where a card couldn't be saved, such as offline. */
  onMakeCard?: () => void
  /** Left out where Ask can't run, such as offline: the popover then offers neither Ask nor Explain. */
  onAsk?: () => void
  onExplain?: () => void
  explainDisabled: boolean
  onCopy: () => void
  /**
   * "Share as image": the passage drawn as a picture by the server. Left out where it can't be: offline, and for a
   * repository's highlights. Hidden for a highlight still `pending`, which the server doesn't have yet.
   */
  onShareImage?: () => void
  onDelete: () => void
  /** Called once it has finished closing, and focus has gone back: what opens next can take the focus. */
  onClosed?: () => void
}) {
  const { t } = useLingui()
  const [confirming, setConfirming] = useState(false)
  const key = item?.key
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset per highlight
  useEffect(() => setConfirming(false), [key])

  const open = item !== null && rect !== null
  const action =
    'flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-[14px] text-r-ink transition hover:bg-r-line/60 eink:hover:bg-transparent'
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => !next && onClose()}
      onOpenChangeComplete={(next) => !next && onClosed?.()}
    >
      <Popover.Portal>
        <Popover.Positioner
          anchor={rect ? { getBoundingClientRect: () => rect } : null}
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="z-[70]"
        >
          <Popover.Popup
            data-tone={tone}
            data-chrome
            data-testid="highlight-popover"
            finalFocus={() => document.getElementById('reader-content')}
            className="max-h-[var(--available-height)] w-[min(272px,calc(100vw-24px))] overflow-y-auto overscroll-contain rounded-2xl border border-r-line bg-r-paper p-2 font-sans text-r-ink shadow-[0_18px_40px_-14px_rgba(18,28,58,.35)] outline-none"
          >
            <Popover.Title className="sr-only">
              <Trans>Highlight</Trans>
            </Popover.Title>
            {item && (
              <>
                <fieldset className="px-3 pt-1.5 pb-2">
                  <legend className="eyebrow mb-2 text-r-muted">
                    <Trans>Colour</Trans>
                  </legend>
                  <div className="flex flex-wrap gap-2">
                    {HIGHLIGHT_COLORS.map((color) => (
                      <label key={color} title={t(COLOR_MESSAGES[color])} className={CHOICE}>
                        <input
                          type="radio"
                          data-testid="highlight-popover-color"
                          data-key={color}
                          name="highlight-colour"
                          value={color}
                          checked={item.color === color}
                          onChange={() => onColor(color)}
                          className="peer sr-only"
                        />
                        <span aria-hidden className={cn('size-7 rounded-full', SHOWN, SWATCH[color])} />
                        <span className={NAME}>{t(COLOR_MESSAGES[color])}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                {onStyle && (
                  <fieldset className="px-3 pt-1.5 pb-2">
                    <legend className="eyebrow mb-2 text-r-muted">
                      <Trans>Style</Trans>
                    </legend>
                    <div className="flex flex-wrap gap-2">
                      {HIGHLIGHT_STYLES.map((style) => (
                        <label key={style} title={t(STYLE_MESSAGES[style])} className={CHOICE}>
                          <input
                            type="radio"
                            data-testid="highlight-popover-style"
                            data-key={style}
                            name="highlight-style"
                            value={style}
                            checked={(item.style ?? DEFAULT_STYLE) === style}
                            onChange={() => onStyle(style)}
                            className="peer sr-only"
                          />
                          <span
                            aria-hidden
                            className={cn(
                              'rounded-md px-1.5 pt-0.5 pb-1 font-serif text-[17px] leading-tight decoration-2 underline-offset-4',
                              SHOWN,
                              SAMPLE[style][item.color],
                              style === 'fill' && FORCED_FILL,
                            )}
                          >
                            {t({
                              message: 'Aa',
                              comment: 'A sample of highlighted text: a capital and a small letter',
                            })}
                          </span>
                          <span className={NAME}>{t(STYLE_MESSAGES[style])}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
                <div className="border-t border-r-line pt-1">
                  <button type="button" data-testid="highlight-popover-note" onClick={onNote} className={action}>
                    <NotebookPen className="size-4 text-r-muted" aria-hidden />
                    {item.note ? t`Edit note` : t`Add note`}
                  </button>
                  {onTags && (
                    <button type="button" data-testid="highlight-popover-tags" onClick={onTags} className={action}>
                      <Tag className="size-4 text-r-muted" aria-hidden />
                      {item.tags?.length ? t`Edit tags` : t`Add tags`}
                    </button>
                  )}
                  {drawnNote && !item.pending && (
                    <button
                      type="button"
                      data-testid="highlight-popover-drawn-note"
                      onClick={drawnNote.onOpen}
                      className={action}
                    >
                      <PenLine className="size-4 text-r-muted" aria-hidden />
                      {drawnNote.exists ? t`Open drawn note` : t`Draw a note`}
                    </button>
                  )}
                  {onMakeCard && (
                    <button type="button" data-testid="highlight-popover-card" onClick={onMakeCard} className={action}>
                      <Layers className="size-4 text-r-muted" aria-hidden />
                      <Trans>Make card</Trans>
                    </button>
                  )}
                  {onAsk && (
                    <button type="button" data-testid="highlight-popover-ask" onClick={onAsk} className={action}>
                      <MessagesSquare className="size-4 text-r-muted" aria-hidden />
                      <Trans>Ask about this</Trans>
                    </button>
                  )}
                  {onExplain && (
                    <button
                      type="button"
                      data-testid="highlight-popover-explain"
                      onClick={onExplain}
                      disabled={explainDisabled}
                      title={explainDisabled ? t`Wait for the current answer to finish` : undefined}
                      className={cn(
                        action,
                        'disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent',
                      )}
                    >
                      <Lightbulb className="size-4 text-r-muted" aria-hidden />
                      <Trans>Explain</Trans>
                    </button>
                  )}
                  <button type="button" data-testid="highlight-popover-copy" onClick={onCopy} className={action}>
                    <Copy className="size-4 text-r-muted" aria-hidden />
                    <Trans>Copy</Trans>
                  </button>
                  {onShareImage && !item.pending && (
                    <button
                      type="button"
                      data-testid="highlight-popover-share-image"
                      onClick={onShareImage}
                      className={action}
                    >
                      <ImageDown className="size-4 text-r-muted" aria-hidden />
                      <Trans>Share as image</Trans>
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="highlight-popover-delete"
                    onClick={() => (item.note && !confirming ? setConfirming(true) : onDelete())}
                    className={cn(action, confirming && 'font-medium text-r-emph')}
                  >
                    <Trash2 className="size-4" aria-hidden />
                    {confirming ? t`Delete highlight and note?` : t`Delete`}
                  </button>
                </div>
              </>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
