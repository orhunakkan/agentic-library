import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Copy, CopyPlus, Trash2 } from 'lucide-react'
import {
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type { Stroke } from '~/shared/notes/format'
import { PAGE_WIDTH } from '~/shared/notes/page'
import { HIGHLIGHTER_COLORS, type Ink, inkShade, type PageColor, PEN_COLORS } from '~/shared/notes/palette'
import { selectionBox } from './canvas/transform'
import type { FrameView } from './PageCanvas'
import { COLOR_NAMES, Divider, ToolButton } from './Toolbar'

/** How far an arrow key moves the selection, in page units: 1 mm, or 1 cm with Shift. */
export const NUDGE = 10
export const SHIFT_NUDGE = 100

/** How much `+` grows the selection about its centre; `-` shrinks it by the same, so one undoes the other. */
export const KEY_SCALE = 1.1

/** The resize handle is drawn this many CSS pixels square, inside a target this large. */
const HANDLE = 12
const HANDLE_TARGET = 44

/** The gap between the box and its bar, and between the bar and the frame's edge, in CSS pixels. */
const GAP = 6

/**
 * Over the frame, clipped to it, and letting the pointer through to the page except on the bar, so a drag inside the
 * box reaches the page and moves the ink. Inline, as it is behaviour the editor relies on.
 */
const LAYER: CSSProperties = { position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }

const within = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max))

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

/** Left and Right, Home and End move focus between a toolbar's buttons, as a toolbar's keyboard pattern has it. */
function moveFocusInBar(event: KeyboardEvent<HTMLDivElement>) {
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button'))
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const last = buttons.length - 1
  const next: Record<string, number> = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: last }
  const index = next[event.key]
  if (index === undefined || at < 0) return
  event.preventDefault()
  event.stopPropagation()
  buttons[(index + buttons.length) % buttons.length]?.focus()
}

/**
 * The swatches the bar offers: the pen's colours when a pen stroke is selected, the highlighter's when one of its is.
 */
function swatchesFor(strokes: readonly Stroke[]): Ink[] {
  const pen = strokes.some((stroke) => stroke.tool === 'pen')
  const highlighter = strokes.some((stroke) => stroke.tool === 'highlighter')
  return [
    ...(pen ? PEN_COLORS.map((color): Ink => ({ tool: 'pen', color })) : []),
    ...(highlighter ? HIGHLIGHTER_COLORS.map((color): Ink => ({ tool: 'highlighter', color })) : []),
  ]
}

/** What can be done with the selection, as the editor does it. */
export interface SelectionActions {
  onDelete: () => void
  onClear: () => void
  onMove: (dx: number, dy: number) => void
  /** Scales the selection about its centre. */
  onScale: (factor: number) => void
  onRecolour: (ink: Ink) => void
  onCopy: () => void
  onDuplicate: () => void
}

/** Tracks the selection toolbar's rendered pixel size so it stays clamped inside the page frame. */
function useBarSize(barRef: RefObject<HTMLDivElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const bar = barRef.current
    if (!bar) return
    const measure = () => setSize({ width: bar.offsetWidth, height: bar.offsetHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(bar)
    return () => observer.disconnect()
  }, [barRef])
  return size
}

/** Projects the selected strokes' bounds and toolbar placement into frame CSS pixels. */
function selectionGeometry(strokes: readonly Stroke[], view: FrameView, barSize: { width: number; height: number }) {
  const { width, height, camera } = view
  const pixelsPerUnit = (width * camera.zoom) / PAGE_WIDTH
  const box = selectionBox(strokes)
  const left = (box.minX - camera.x) * pixelsPerUnit
  const top = (box.minY - camera.y) * pixelsPerUnit
  const right = (box.maxX - camera.x) * pixelsPerUnit
  const bottom = (box.maxY - camera.y) * pixelsPerUnit
  const above = top - GAP - barSize.height
  return {
    left,
    top,
    right,
    bottom,
    barTop: within(above >= GAP ? above : bottom + GAP, GAP, height - barSize.height - GAP),
    barLeft: within(left, GAP, width - barSize.width - GAP),
  }
}

/** Floating action bar above or below the selection: tool colour swatches, Copy, Duplicate, and Delete. */
function SelectionToolbar({
  barRef,
  strokes,
  pageColor,
  style,
  actions,
}: {
  barRef: RefObject<HTMLDivElement | null>
  strokes: readonly Stroke[]
  pageColor: PageColor
  style: CSSProperties
  actions: Pick<SelectionActions, 'onRecolour' | 'onCopy' | 'onDuplicate' | 'onDelete'>
}) {
  const { t } = useLingui()
  const swatches = swatchesFor(strokes)
  /** A colour is pressed when every selected stroke of its tool is in it. */
  const inColour = (ink: Ink) => strokes.every((stroke) => stroke.tool !== ink.tool || stroke.color === ink.color)
  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label={t`Selection`}
      data-testid="note-selection-bar"
      data-selection-bar
      className="flex items-center gap-0.5 rounded-full border border-line bg-surface p-1 shadow-[0_1px_4px_rgb(0_0_0/0.18)]"
      style={style}
      onKeyDown={moveFocusInBar}
    >
      {swatches.map((ink) => (
        <SwatchButton
          key={`${ink.tool}-${ink.color}`}
          ink={ink}
          pageColor={pageColor}
          pressed={inColour(ink)}
          onClick={() => actions.onRecolour(ink)}
        />
      ))}
      {swatches.length > 0 && <Divider />}
      <ToolButton label={t`Copy selection`} onClick={actions.onCopy} testId="note-selection-copy">
        <Copy className="size-[18px]" aria-hidden />
      </ToolButton>
      <ToolButton label={t`Duplicate selection`} onClick={actions.onDuplicate} testId="note-selection-duplicate">
        <CopyPlus className="size-[18px]" aria-hidden />
      </ToolButton>
      <ToolButton label={t`Delete selection`} onClick={actions.onDelete} testId="note-selection-delete">
        <Trash2 className="size-[18px]" aria-hidden />
      </ToolButton>
    </div>
  )
}

/** Runs the selection keyboard command matching `event`, returning whether the key was handled. */
function applySelectionKey(
  event: KeyboardEvent<HTMLDivElement>,
  { onMove, onScale, onDelete, onClear }: Pick<SelectionActions, 'onMove' | 'onScale' | 'onDelete' | 'onClear'>,
): boolean {
  const arrow = ARROWS[event.key]
  if (arrow) {
    const step = event.shiftKey ? SHIFT_NUDGE : NUDGE
    onMove(arrow[0] * step, arrow[1] * step)
    return true
  }
  switch (event.key) {
    case '+':
    case '=':
      onScale(KEY_SCALE)
      return true
    case '-':
      onScale(1 / KEY_SCALE)
      return true
    case 'Delete':
    case 'Backspace':
      onDelete()
      return true
    case 'Escape':
      onClear()
      return true
    default:
      return false
  }
}

/**
 * The selected strokes of a page, shown over its frame through its camera: a dashed box round their ink with a resize
 * handle at its bottom right, and above it (below it near the top of the frame, and always inside the frame) a bar to
 * recolour, copy, duplicate or delete them. The bar shows the pen's colours when a pen stroke is selected and the
 * highlighter's when a highlighter stroke is, and each colour recolours only the strokes of its tool. The box is a
 * group that takes focus whenever a selection is made, so the keyboard works on it at once: Delete or Backspace
 * deletes, Escape clears, the arrow keys move the strokes by 1 mm, or 1 cm with Shift, and `+` and `-` resize them by
 * 10% about the box's centre. The handle is the pointer's alone, as `+` and `-` do its work. While the strokes are
 * being moved or resized on the page, the box and bar step aside.
 */
export function SelectionBox({
  strokes,
  view,
  pageColor,
  focusKey,
  focused,
  actions,
}: {
  strokes: readonly Stroke[]
  view: FrameView
  pageColor: PageColor
  /** Changes each time a selection is made, to move focus to the box. */
  focusKey: number
  /**
   * The `focusKey` the box last took focus for, kept by the editor: the box is put away with its page's canvas far from
   * view, and coming back mustn't take focus from wherever the reader has gone since.
   */
  focused: { current: number }
  actions: SelectionActions
}) {
  const { t } = useLingui()
  const groupRef = useRef<HTMLDivElement>(null)
  const hintId = useId()
  const barRef = useRef<HTMLDivElement>(null)
  const barSize = useBarSize(barRef)

  /** The group takes focus once for each selection made, not after each change to it, which keeps it anyway. */
  useEffect(() => {
    if (focused.current === focusKey) return
    focused.current = focusKey
    groupRef.current?.focus({ preventScroll: true })
  }, [focusKey, focused])

  const { left, top, right, bottom, barTop, barLeft } = selectionGeometry(strokes, view, barSize)
  const hidden: CSSProperties = view.busy ? { opacity: 0 } : {}

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return
    if (!applySelectionKey(event, actions)) return
    event.preventDefault()
    event.stopPropagation()
  }

  const count = strokes.length
  return (
    <div style={LAYER} data-selection-layer>
      {/** What the keyboard does to the selection, given as the box's description, as nothing on screen says it. */}
      <span id={hintId} hidden>
        <Trans>
          Arrow keys move the strokes, Shift with an arrow key moves them further, plus and minus resize them, Delete
          deletes them, and Escape clears the selection.
        </Trans>
      </span>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset can't be a focusable box over the canvas */}
      <div
        ref={groupRef}
        role="group"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the keyboard moves and deletes the selection from its box
        tabIndex={0}
        aria-label={t`${plural(count, { one: '# stroke selected', other: '# strokes selected' })}`}
        aria-describedby={hintId}
        data-testid="note-selection"
        className="rounded-[3px] border-[1.5px] border-dashed border-accent outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
        style={{ position: 'absolute', left, top, width: right - left, height: bottom - top, ...hidden }}
        onKeyDown={onKeyDown}
      />
      <div
        data-selection-resize
        data-testid="note-selection-resize"
        aria-hidden
        className="flex cursor-nwse-resize items-center justify-center"
        style={{
          position: 'absolute',
          left: right - HANDLE_TARGET / 2,
          top: bottom - HANDLE_TARGET / 2,
          width: HANDLE_TARGET,
          height: HANDLE_TARGET,
          pointerEvents: 'auto',
          touchAction: 'none',
          ...hidden,
        }}
      >
        <span
          className="rounded-[2px] border-[1.5px] border-accent bg-surface"
          style={{ width: HANDLE, height: HANDLE }}
        />
      </div>
      <SelectionToolbar
        barRef={barRef}
        strokes={strokes}
        pageColor={pageColor}
        style={{ position: 'absolute', left: barLeft, top: barTop, pointerEvents: 'auto', ...hidden }}
        actions={actions}
      />
    </div>
  )
}

/** A colour in the selection's bar, named with its tool ("Green pen"), as green is in both palettes. */
function SwatchButton({
  ink,
  pageColor,
  pressed,
  onClick,
}: {
  ink: Ink
  pageColor: PageColor
  pressed: boolean
  onClick: () => void
}) {
  const { t } = useLingui()
  const color = t(COLOR_NAMES[ink.color])
  const label = ink.tool === 'pen' ? t`${color} pen` : t`${color} highlighter`
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      data-testid="note-selection-color"
      data-key={ink.color}
      data-tool={ink.tool}
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-full transition hover:bg-panel aria-pressed:bg-panel aria-pressed:ring-2 aria-pressed:ring-accent/60"
    >
      <span
        className={
          ink.tool === 'pen' ? 'size-6 rounded-full border border-line' : 'h-4 w-7 rounded-[3px] border border-line'
        }
        style={{ background: inkShade(ink, pageColor) }}
        aria-hidden
      />
    </button>
  )
}
