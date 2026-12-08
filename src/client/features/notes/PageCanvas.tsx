import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { pointCount, type Stroke } from '~/shared/notes/format'
import { MAX_POINTS_PER_STROKE } from '~/shared/notes/limits'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import type { Ink, PageColor } from '~/shared/notes/palette'
import { type Camera, FIT, zoomAround } from './canvas/camera'
import { frameAnchor, gestureOf, wheelCamera } from './canvas/gestures'
import { addPoint, isDrawingPointer, isStylusTouch, type PageBox, toPagePoint } from './canvas/input'
import { drawStroke, renderPage, setView } from './canvas/render'
import { FULL_ROOM, isFull, type PageRoom } from './room'

/** The ink the next stroke is drawn in. */
export type StrokeInk = Ink & { width: Stroke['width'] }

/**
 * On the page, text selection and the long-press callout are off, and a finger may only scroll: no double-tap or pinch
 * zoom. Inline, not classes, as they are behaviour the editor relies on rather than looks.
 */
const NO_SELECTION: CSSProperties = {
  userSelect: 'none',
  WebkitUserSelect: 'none',
  WebkitTouchCallout: 'none',
  touchAction: 'pan-x pan-y',
}

/** The page is never drawn wider than this on screen, in CSS pixels. */
export const MAX_PAGE_WIDTH = 900

/**
 * What the pointer that is down is doing: drawing a stroke (with the parts of it already ended at their point limit),
 * or erasing, from the last place it was.
 */
type Live =
  | { kind: 'draw'; pointerId: number; box: PageBox; camera: Camera; ended: Stroke[]; stroke: Stroke; points: number }
  | { kind: 'erase'; pointerId: number; box: PageBox; camera: Camera; at: [number, number] }

/** The canvas's size in its own pixels for a page `width` CSS pixels wide, sharp on a high-density screen. */
function sizeCanvas(canvas: HTMLCanvasElement, width: number): number {
  const ratio = window.devicePixelRatio || 1
  const pixels = Math.round(width * ratio)
  const height = Math.round((width * PAGE_HEIGHT * ratio) / PAGE_WIDTH)
  if (canvas.width !== pixels) canvas.width = pixels
  if (canvas.height !== height) canvas.height = height
  return pixels / PAGE_WIDTH
}

/** The points a pointer event carries: every coalesced one where the browser keeps them, else the event itself. */
function pointsOf(event: PointerEvent): PointerEvent[] {
  const coalesced = event.getCoalescedEvents?.() ?? []
  return coalesced.length > 0 ? coalesced : [event]
}

/**
 * The page a note is drawn on: the committed strokes on one canvas, redrawn only when they change, and the stroke being
 * drawn on an overlay above it, redrawn once a frame. A pen or a mouse draws, or erases while `ink` is null; a finger
 * scrolls and never draws.
 */
export function PageCanvas({
  label = 'Note page',
  strokes,
  pageColor,
  ink,
  room = FULL_ROOM,
  camera = FIT,
  onCamera,
  onStrokes,
  onErase,
}: {
  /** The page's accessible name, such as "Page 2 of 5". */
  label?: string
  strokes: readonly Stroke[]
  pageColor: PageColor
  /** The ink of the next stroke, or null while the eraser is in hand. */
  ink: StrokeInk | null
  /** How much more ink the page can take: a stroke ends where it runs out, and none starts on a full page. */
  room?: PageRoom
  /** The part of the page the frame shows: the whole page by default. */
  camera?: Camera
  /** Called with the camera a wheel or a pinch moved to. Without it, the page doesn't zoom. */
  onCamera?: (camera: Camera) => void
  /** Called with a stroke once it ends: in more than one part when it was split at its point limit. */
  onStrokes: (ended: Stroke[]) => void
  /** Called with each stretch of an eraser drag, as [x, y, …] in page units, and with null when the drag ends. */
  onErase: (path: number[] | null) => void
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const baseRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const liveRef = useRef<Live | null>(null)
  const frameRequest = useRef(0)
  const [width, setWidth] = useState(0)
  /**
   * The camera as the frame's listeners last moved it, ahead of the next render, so wheel events that come quicker than
   * renders add up.
   */
  const cameraRef = useRef(camera)
  cameraRef.current = camera
  const onCameraRef = useRef(onCamera)
  onCameraRef.current = onCamera

  /** The page takes the width of the box around it, which has no padding, so its content width is all of it. */
  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box) return
    const measure = () => setWidth(Math.min(MAX_PAGE_WIDTH, box.clientWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const canvas = baseRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context || width === 0) return
    const scale = sizeCanvas(canvas, width)
    renderPage(context, { version: 1, strokes: [...strokes] }, { pageColor, scale, camera })
  }, [strokes, pageColor, width, camera])

  const drawLive = () => {
    frameRequest.current = 0
    const canvas = overlayRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    const scale = sizeCanvas(canvas, width)
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, canvas.width, canvas.height)
    const live = liveRef.current
    if (live?.kind !== 'draw') return
    setView(context, scale, live.camera)
    for (const part of live.ended) drawStroke(context, part, pageColor)
    drawStroke(context, live.stroke, pageColor, false)
  }

  const scheduleDraw = () => {
    if (!frameRequest.current) frameRequest.current = requestAnimationFrame(drawLive)
  }

  useEffect(() => () => cancelAnimationFrame(frameRequest.current), [])

  /** iPadOS scrolls under the Pencil unless its touch is cancelled; a finger's touch is left alone, so it scrolls. */
  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    const cancelStylus = (event: TouchEvent) => {
      if (isStylusTouch(event)) event.preventDefault()
    }
    frame.addEventListener('touchstart', cancelStylus, { passive: false })
    frame.addEventListener('touchmove', cancelStylus, { passive: false })
    return () => {
      frame.removeEventListener('touchstart', cancelStylus)
      frame.removeEventListener('touchmove', cancelStylus)
    }
  }, [])

  /**
   * Ctrl or ⌘ with the wheel, or a trackpad pinch, zooms the page, and a plain wheel pans it while zoomed in. Safari
   * sends a pinch as gesture events, which are always cancelled so Safari never zooms the document here. While a stroke
   * is drawn the camera holds still, as the stroke is drawn through the camera it began with.
   */
  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    const moveCamera = (next: Camera) => {
      const move = onCameraRef.current
      if (!move) return
      cameraRef.current = next
      move(next)
    }
    const onWheel = (event: WheelEvent) => {
      if (liveRef.current) {
        if (event.ctrlKey || event.metaKey) event.preventDefault()
        return
      }
      const next = wheelCamera(cameraRef.current, event, frame.getBoundingClientRect())
      if (!next) return
      event.preventDefault()
      moveCamera(next)
    }
    /** The camera when the gesture began: Safari's scale is the pinch's since then. */
    let gestureStart: Camera | null = null
    const onGestureStart = (event: Event) => {
      event.preventDefault()
      gestureStart = cameraRef.current
    }
    const onGestureChange = (event: Event) => {
      event.preventDefault()
      const gesture = gestureOf(event)
      if (!gesture || liveRef.current) return
      gestureStart ??= cameraRef.current
      const anchor = frameAnchor(frame.getBoundingClientRect(), gesture.clientX, gesture.clientY)
      moveCamera(zoomAround(gestureStart, gesture.scale, anchor))
    }
    const onGestureEnd = (event: Event) => {
      event.preventDefault()
      gestureStart = null
    }
    frame.addEventListener('wheel', onWheel, { passive: false })
    frame.addEventListener('gesturestart', onGestureStart)
    frame.addEventListener('gesturechange', onGestureChange)
    frame.addEventListener('gestureend', onGestureEnd)
    return () => {
      frame.removeEventListener('wheel', onWheel)
      frame.removeEventListener('gesturestart', onGestureStart)
      frame.removeEventListener('gesturechange', onGestureChange)
      frame.removeEventListener('gestureend', onGestureEnd)
    }
  }, [])

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (liveRef.current || !isDrawingPointer(event) || (ink && isFull(room))) return
    if (event.pointerType === 'pen') event.preventDefault()
    const target = event.currentTarget
    try {
      target.setPointerCapture(event.pointerId)
    } catch {
      /** The pointer is already gone (lifted before this ran); its events end the stroke as they would anyway. */
    }
    const rect = target.getBoundingClientRect()
    const box = { left: rect.left, top: rect.top, width: rect.width }
    /** The camera a wheel moved to may not be rendered yet, and the pen draws where the page now is. */
    const camera = cameraRef.current
    const [x, y, pressure] = toPagePoint(event, box, camera)
    const { pointerId } = event
    if (ink) {
      const stroke = { ...ink, points: [x, y, pressure] }
      liveRef.current = { kind: 'draw', pointerId, box, camera, ended: [], stroke, points: 1 }
      scheduleDraw()
    } else {
      liveRef.current = { kind: 'erase', pointerId, box, camera, at: [x, y] }
      onErase([x, y])
    }
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const live = liveRef.current
    if (!live || live.pointerId !== event.pointerId) return
    for (const point of pointsOf(event.nativeEvent)) {
      const pagePoint = toPagePoint(point, live.box, live.camera)
      if (live.kind === 'draw') {
        const pointsBefore = pointCount(live.stroke)
        const startsAnother = pointsBefore >= MAX_POINTS_PER_STROKE
        if (live.points >= room.points || (startsAnother && live.ended.length + 1 >= room.strokes)) break
        const next = addPoint(live.stroke, pagePoint)
        if (next.ended) live.ended.push(next.ended)
        if (next.ended || pointCount(next.live) > pointsBefore) live.points++
        live.stroke = next.live
      } else if (pagePoint[0] !== live.at[0] || pagePoint[1] !== live.at[1]) {
        onErase([...live.at, pagePoint[0], pagePoint[1]])
        live.at = [pagePoint[0], pagePoint[1]]
      }
    }
    if (live.kind === 'draw') scheduleDraw()
  }

  const endPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const live = liveRef.current
    if (!live || live.pointerId !== event.pointerId) return
    liveRef.current = null
    if (live.kind === 'erase') {
      onErase(null)
      return
    }
    onStrokes([...live.ended, live.stroke])
    scheduleDraw()
  }

  const height = (width * PAGE_HEIGHT) / PAGE_WIDTH
  return (
    <div ref={boxRef} className="w-full">
      <div
        ref={frameRef}
        role="img"
        aria-label={label}
        data-testid="note-page"
        data-strokes={strokes.length}
        className="relative mx-auto overflow-hidden rounded-sm shadow-[0_1px_3px_rgb(0_0_0/0.18)]"
        style={{ width, height, cursor: ink ? 'crosshair' : 'cell', ...NO_SELECTION }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onContextMenu={(event) => event.preventDefault()}
      >
        <canvas ref={baseRef} className="absolute inset-0 size-full" aria-hidden />
        <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 size-full" aria-hidden />
      </div>
    </div>
  )
}
