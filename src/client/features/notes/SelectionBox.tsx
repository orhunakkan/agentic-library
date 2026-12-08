import { Trash2 } from 'lucide-react'
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type { Stroke } from '~/shared/notes/format'
import { PAGE_WIDTH } from '~/shared/notes/page'
import { selectionBox } from './canvas/transform'
import type { FrameView } from './PageCanvas'
import { ToolButton } from './Toolbar'

/** How far an arrow key moves the selection, in page units: 1 mm, or 1 cm with Shift. */
export const NUDGE = 10
export const SHIFT_NUDGE = 100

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
 * The selected strokes of a page, shown over its frame through its camera: a dashed box round their ink, and above it
 * (below it near the top of the frame, and always inside the frame) a bar of what can be done with them. The box is a
 * group that takes focus whenever a selection is made, so the keyboard works on it at once: Delete or Backspace
 * deletes, Escape clears, and the arrow keys move the strokes by 1 mm, or 1 cm with Shift. While the strokes are being
 * moved on the page, the box and bar step aside.
 */
export function SelectionBox({
  strokes,
  view,
  focusKey,
  onDelete,
  onClear,
  onMove,
  children,
}: {
  strokes: readonly Stroke[]
  view: FrameView
  /** Changes each time a selection is made, to move focus to the box. */
  focusKey: number
  onDelete: () => void
  onClear: () => void
  onMove: (dx: number, dy: number) => void
  /** More of the bar's buttons, before Delete. */
  children?: ReactNode
}) {
  const groupRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const [barSize, setBarSize] = useState({ width: 0, height: 0 })

  /** The group takes focus each time a selection is made, not after each change to it, which keeps it anyway. */
  // biome-ignore lint/correctness/useExhaustiveDependencies: focusKey is the signal to focus again
  useEffect(() => {
    groupRef.current?.focus({ preventScroll: true })
  }, [focusKey])

  useLayoutEffect(() => {
    const bar = barRef.current
    if (!bar) return
    const measure = () => setBarSize({ width: bar.offsetWidth, height: bar.offsetHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(bar)
    return () => observer.disconnect()
  }, [])

  const { width, height, camera, busy } = view
  const pixelsPerUnit = (width * camera.zoom) / PAGE_WIDTH
  const box = selectionBox(strokes)
  const left = (box.minX - camera.x) * pixelsPerUnit
  const top = (box.minY - camera.y) * pixelsPerUnit
  const right = (box.maxX - camera.x) * pixelsPerUnit
  const bottom = (box.maxY - camera.y) * pixelsPerUnit
  const above = top - GAP - barSize.height
  const barTop = within(above >= GAP ? above : bottom + GAP, GAP, height - barSize.height - GAP)
  const barLeft = within(left, GAP, width - barSize.width - GAP)
  const hidden: CSSProperties = busy ? { opacity: 0 } : {}

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return
    const arrow = ARROWS[event.key]
    if (arrow) {
      const step = event.shiftKey ? SHIFT_NUDGE : NUDGE
      onMove(arrow[0] * step, arrow[1] * step)
    } else if (event.key === 'Delete' || event.key === 'Backspace') onDelete()
    else if (event.key === 'Escape') onClear()
    else return
    event.preventDefault()
    event.stopPropagation()
  }

  const count = strokes.length
  return (
    <div style={LAYER} data-selection-layer>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset can't be a focusable box over the canvas */}
      <div
        ref={groupRef}
        role="group"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the keyboard moves and deletes the selection from its box
        tabIndex={0}
        aria-label={`${count} ${count === 1 ? 'stroke' : 'strokes'} selected`}
        data-testid="note-selection"
        className="rounded-[3px] border-[1.5px] border-dashed border-accent outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
        style={{ position: 'absolute', left, top, width: right - left, height: bottom - top, ...hidden }}
        onKeyDown={onKeyDown}
      />
      <div
        ref={barRef}
        role="toolbar"
        aria-label="Selection"
        data-testid="note-selection-bar"
        data-selection-bar
        className="flex items-center gap-0.5 rounded-full border border-line bg-surface p-1 shadow-[0_1px_4px_rgb(0_0_0/0.18)]"
        style={{ position: 'absolute', left: barLeft, top: barTop, pointerEvents: 'auto', ...hidden }}
        onKeyDown={moveFocusInBar}
      >
        {children}
        <ToolButton label="Delete selection" onClick={onDelete} testId="note-selection-delete">
          <Trash2 className="size-[18px]" aria-hidden />
        </ToolButton>
      </div>
    </div>
  )
}
