import { useLingui } from '@lingui/react/macro'
import {
  type CSSProperties,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { notePageOf, pointCount, type Stroke } from '~/shared/notes/format'
import { MAX_POINTS_PER_STROKE } from '~/shared/notes/limits'
import { inDrawOrder } from '~/shared/notes/outline'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import { type Ink, inkShade, type PageColor } from '~/shared/notes/palette'
import { DEFAULT_TEMPLATE, type PageTemplate } from '~/shared/notes/templates'
import type { Box } from './canvas/bounds'
import { type Camera, FIT, zoomAround } from './canvas/camera'
import {
  fingersOf,
  frameAnchor,
  gestureOf,
  pinchCamera,
  previewTransform,
  type TouchPoint,
  wheelCamera,
} from './canvas/gestures'
import { addPoint, isDrawingPointer, isStylusTouch, type PageBox, toPagePoint } from './canvas/input'
import { addLassoPoint, strokesInLasso } from './canvas/lasso'
import { drawStroke, renderPage, setView } from './canvas/render'
import { clampMove, clampScale, scaleStrokes, selectionBox } from './canvas/transform'
import { FULL_ROOM, isFull, type PageRoom } from './room'
import type { PointerMode } from './tools'

/** The ink the next stroke is drawn in. */
export type StrokeInk = Ink & { width: Stroke['width'] }

/**
 * On the page, text selection and the long-press callout are off, and the browser's own zoom is off: a finger may only
 * scroll. The browser would zoom the whole document, taking the sticky toolbar and the column off screen and stretching
 * the canvases until they blur; a palm resting while the pen writes would pinch the page mid-stroke; and a double tap
 * would zoom on quick taps. The page zooms inside its own frame instead, with two fingers, the wheel or its buttons.
 * Inline, not classes, as they are behaviour the editor relies on rather than looks.
 */
const NO_SELECTION: CSSProperties = {
  userSelect: 'none',
  WebkitUserSelect: 'none',
  WebkitTouchCallout: 'none',
  touchAction: 'pan-x pan-y',
}

/** A pinch is shown by transforming the canvases from their top left, which `previewTransform` counts from. */
const FROM_TOP_LEFT: CSSProperties = { transformOrigin: '0 0' }

/**
 * The frame clips the canvases to the page and places them, and what is drawn over it, from its top left. Inline, as
 * the zoom and the selection's box rely on it: a canvas that spilled out of the frame would cover what comes after.
 */
const CLIPPED: CSSProperties = { position: 'relative', overflow: 'hidden' }

/** The page is never drawn wider than this on screen, in CSS pixels. */
export const MAX_PAGE_WIDTH = 900

/** A strip's paper in a book's text, for app.css to size: how much of the page it shows from its top, in page units. */
export const paperStyle = (height: number) => ({ '--ink-strip-height': height }) as CSSProperties

/** The lasso and the box round a selection being moved are drawn this many CSS pixels wide, at any zoom. */
const SELECTION_LINE = 1.5

/** Their dashes and gaps, in CSS pixels. */
const SELECTION_DASH = [6, 4]

/** What the frame shows, for what is drawn over it: its size in CSS pixels, its camera, and whether ink is moving. */
export interface FrameView {
  width: number
  height: number
  camera: Camera
  /** Whether the selection is being moved or resized, so its box and bar step aside while the overlay shows it. */
  busy: boolean
}

const NO_STROKES: readonly Stroke[] = []

/** Where a finger draws, it doesn't scroll. */
const FINGERS_DRAW: CSSProperties = { touchAction: 'none' }

const MODE_CURSOR: Record<PointerMode['kind'], string> = { ink: 'crosshair', erase: 'cell', select: 'default' }

interface LiveBase {
  pointerId: number
  box: PageBox
  camera: Camera
}

interface SelectionDragBase extends LiveBase {
  strokes: readonly Stroke[]
  around: Box
  from: [number, number]
}

/**
 * What the pointer that is down is doing: drawing a stroke (with the parts of it already ended at their point limit),
 * erasing, from the last place it was, drawing a lasso through page points [x, y, …], moving the selected strokes from
 * where it went down, by a move already kept on the page, or resizing them about the top left of their box `around` by
 * a factor already kept from 0.2 to 5 and on the page.
 */
type Live =
  | (LiveBase & { kind: 'draw'; ended: Stroke[]; stroke: Stroke; points: number })
  | (LiveBase & { kind: 'erase'; at: [number, number] })
  | (LiveBase & { kind: 'lasso'; path: number[] })
  | (SelectionDragBase & { kind: 'move'; by: [number, number] })
  | (SelectionDragBase & { kind: 'resize'; factor: number })

/** Pointer interaction callbacks shared by `PageCanvas` props and `useCanvasPointer`. */
interface CanvasPointerCallbacks {
  /** Called with a stroke once it ends: in more than one part when it was split at its point limit. */
  onStrokes: (ended: Stroke[]) => void
  /** Called with each stretch of an eraser drag, as [x, y, …] in page units, and with null when the drag ends. */
  onErase: (path: number[] | null) => void
  /** Called instead of the end of a drag when a pen takes over from the finger erasing: nothing is to be erased. */
  onEraseDropped?: () => void
  /** Called with the places of the strokes a lasso went round once it lifts: none for a tap, to clear the selection. */
  onSelect?: (indices: Set<number>) => void
  /** Called with a move of the selection in whole page units, kept on the page, once the pointer lifts. */
  onMove?: (dx: number, dy: number) => void
  /** Called with a resize of the selection about its box's top left, kept from 0.2 to 5 and on the page. */
  onResize?: (factor: number) => void
  /** Called as a pen goes down on the page, whatever its tool. */
  onPen?: () => void
}

/**
 * The factor a drag of the box's bottom right corner by (dx, dy) scales it by, keeping its shape: how far the moved
 * corner lies along the box's diagonal from its top left. A box of no size stays as it is.
 */
function cornerFactor(around: Box, dx: number, dy: number): number {
  const width = around.maxX - around.minX
  const height = around.maxY - around.minY
  const length = width * width + height * height
  return length === 0 ? 1 : ((width + dx) * width + (height + dy) * height) / length
}

const inside = (box: Box, x: number, y: number) => x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY

/** Draws a dashed line through page points [x, y, …], `SELECTION_LINE` CSS pixels wide whatever the zoom. */
function drawDashed(
  context: CanvasRenderingContext2D,
  path: readonly number[],
  pixelsPerUnit: number,
  pageColor: PageColor,
  closed: boolean,
) {
  const ratio = window.devicePixelRatio || 1
  context.strokeStyle = inkShade({ tool: 'pen', color: 'blue' }, pageColor)
  context.lineWidth = (SELECTION_LINE * ratio) / pixelsPerUnit
  context.setLineDash(SELECTION_DASH.map((length) => (length * ratio) / pixelsPerUnit))
  context.beginPath()
  for (let i = 0; i < path.length; i += 2) {
    if (i === 0) context.moveTo(path[0] as number, path[1] as number)
    else context.lineTo(path[i] as number, path[i + 1] as number)
  }
  if (closed) context.closePath()
  context.stroke()
  context.setLineDash([])
}

/** Draws a closed dashed rectangle in page units, `SELECTION_LINE` CSS pixels wide whatever the zoom. */
function drawDashedBox(
  context: CanvasRenderingContext2D,
  { minX, minY, maxX, maxY }: Box,
  pixelsPerUnit: number,
  pageColor: PageColor,
) {
  drawDashed(context, [minX, minY, maxX, minY, maxX, maxY, minX, maxY], pixelsPerUnit, pageColor, true)
}

/** Draws the in-progress stroke, lasso, move preview, or resize preview onto the overlay canvas. */
function drawLiveOverlay(
  context: CanvasRenderingContext2D,
  live: Exclude<Live, { kind: 'erase' }>,
  pixelsPerUnit: number,
  pageColor: PageColor,
): void {
  switch (live.kind) {
    case 'lasso':
      drawDashed(context, live.path, pixelsPerUnit, pageColor, false)
      return
    case 'move': {
      const [dx, dy] = live.by
      context.translate(dx, dy)
      for (const stroke of inDrawOrder(live.strokes)) drawStroke(context, stroke, pageColor)
      drawDashedBox(context, live.around, pixelsPerUnit, pageColor)
      return
    }
    case 'resize': {
      const { minX, minY, maxX, maxY } = live.around
      /** Scaled as they will be stored, not stretched by the view, as widths stay as they are. */
      for (const stroke of inDrawOrder(scaleStrokes(live.strokes, [minX, minY], live.factor)))
        drawStroke(context, stroke, pageColor)
      const scaled: Box = {
        minX,
        minY,
        maxX: minX + (maxX - minX) * live.factor,
        maxY: minY + (maxY - minY) * live.factor,
      }
      drawDashedBox(context, scaled, pixelsPerUnit, pageColor)
      return
    }
    case 'draw':
      for (const part of live.ended) drawStroke(context, part, pageColor)
      drawStroke(context, live.stroke, pageColor, false)
      return
  }
}

/** Builds the initial `Live` state when a drawing, erasing, or selecting pointer goes down. */
function startLive({
  mode,
  event,
  box,
  camera,
  selected,
  point,
}: {
  mode: PointerMode
  event: ReactPointerEvent<HTMLDivElement>
  box: PageBox
  camera: Camera
  selected: readonly Stroke[]
  point: readonly [number, number, number]
}): Live {
  const [x, y, pressure] = point
  const base: LiveBase = { pointerId: event.pointerId, box, camera }
  if (mode.kind === 'ink') {
    return { ...base, kind: 'draw', ended: [], stroke: { ...mode.ink, points: [x, y, pressure] }, points: 1 }
  }
  if (mode.kind === 'erase') return { ...base, kind: 'erase', at: [x, y] }
  const around = selected.length > 0 ? selectionBox(selected) : null
  const onHandle = event.target instanceof Element && event.target.closest('[data-selection-resize]')
  if (around && onHandle) {
    return { ...base, kind: 'resize', strokes: selected, around, from: [x, y], factor: 1 }
  }
  if (around && inside(around, x, y)) {
    return { ...base, kind: 'move', strokes: selected, around, from: [x, y], by: [0, 0] }
  }
  return { ...base, kind: 'lasso', path: [x, y] }
}

type DrawLive = Extract<Live, { kind: 'draw' }>

/** Appends one point to a live stroke in place; returns false once the page has no room for more. */
function advanceDrawLive(live: DrawLive, pagePoint: readonly [number, number, number], room: PageRoom): boolean {
  const pointsBefore = pointCount(live.stroke)
  const startsAnother = pointsBefore >= MAX_POINTS_PER_STROKE
  if (live.points >= room.points || (startsAnother && live.ended.length + 1 >= room.strokes)) return false
  const next = addPoint(live.stroke, pagePoint)
  if (next.ended) live.ended.push(next.ended)
  if (next.ended || pointCount(next.live) > pointsBefore) live.points++
  live.stroke = next.live
  return true
}

interface StepLiveContext {
  room: PageRoom
  moving: boolean
  onErase: (path: number[] | null) => void
  onStartMoving: () => void
}

/** Updates `live` in place for one pointer sample; returns false to stop processing remaining coalesced points. */
function stepLive(live: Live, pagePoint: readonly [number, number, number], context: StepLiveContext): boolean {
  switch (live.kind) {
    case 'draw':
      return advanceDrawLive(live, pagePoint, context.room)
    case 'erase':
      if (pagePoint[0] !== live.at[0] || pagePoint[1] !== live.at[1]) {
        context.onErase([...live.at, pagePoint[0], pagePoint[1]])
        live.at = [pagePoint[0], pagePoint[1]]
      }
      return true
    case 'lasso':
      addLassoPoint(live.path, pagePoint[0], pagePoint[1])
      return true
    case 'move':
      live.by = clampMove(live.around, pagePoint[0] - live.from[0], pagePoint[1] - live.from[1])
      if (!context.moving && (live.by[0] !== 0 || live.by[1] !== 0)) context.onStartMoving()
      return true
    case 'resize': {
      const { around } = live
      const factor = cornerFactor(around, pagePoint[0] - live.from[0], pagePoint[1] - live.from[1])
      live.factor = clampScale(around, [around.minX, around.minY], factor)
      if (!context.moving && live.factor !== 1) context.onStartMoving()
      return true
    }
  }
}

/** Commits a finished pointer interaction to its page callback and redraws the overlay when one was drawn. */
function commitLive(
  live: Live,
  {
    strokes,
    callbacks,
    scheduleDraw,
    setMoving,
  }: {
    strokes: readonly Stroke[]
    callbacks: CanvasPointerCallbacks
    scheduleDraw: () => void
    setMoving: (moving: boolean) => void
  },
): void {
  if (live.kind === 'erase') {
    callbacks.onErase(null)
    return
  }
  scheduleDraw()
  switch (live.kind) {
    case 'draw':
      callbacks.onStrokes([...live.ended, live.stroke])
      return
    case 'lasso':
      callbacks.onSelect?.(strokesInLasso(strokes, live.path))
      return
    case 'move': {
      setMoving(false)
      const [dx, dy] = live.by
      if (dx !== 0 || dy !== 0) callbacks.onMove?.(dx, dy)
      return
    }
    case 'resize':
      setMoving(false)
      if (live.factor !== 1) callbacks.onResize?.(live.factor)
      return
  }
}

/** Shared DOM frame, gesture refs, camera updater, and listener signal for frame gesture bindings. */
interface GestureBindingContext {
  frame: HTMLDivElement
  liveRef: RefObject<Live | null>
  pinchRef: RefObject<Pinch | null>
  fingersRef: RefObject<readonly number[]>
  cameraRef: RefObject<Camera>
  moveCamera: (next: Camera) => void
  signal: AbortSignal
}

/**
 * Tracks whether a pen is currently on the page. Chrome's touches don't say that they are a pen's, as Safari's do, but
 * its pointerdown comes first and does. Without this, Chrome on Android scrolls under the pen and cancels the stroke.
 */
function trackPenDown(frame: HTMLDivElement, signal: AbortSignal): () => boolean {
  let penDown = false
  const onPenDown = (event: PointerEvent) => {
    if (event.pointerType === 'pen') penDown = true
  }
  const onPenUp = (event: PointerEvent) => {
    if (event.pointerType === 'pen') penDown = false
  }
  frame.addEventListener('pointerdown', onPenDown, { capture: true, signal })
  frame.addEventListener('pointerup', onPenUp, { capture: true, signal })
  frame.addEventListener('pointercancel', onPenUp, { capture: true, signal })
  return () => penDown
}

/** Attaches touchstart/move/end/cancel handlers for two-finger pinch/pan and stylus palm rejection. */
function bindTouchPinch({
  frame,
  canvases,
  liveRef,
  cameraRef,
  onCameraRef,
  pinchRef,
  fingersRef,
  heldRef,
  moveCamera,
  endPinchRef,
  signal,
}: GestureBindingContext & {
  canvases: () => (HTMLCanvasElement | null)[]
  onCameraRef: RefObject<((camera: Camera) => void) | undefined>
  heldRef: RefObject<Set<number>>
  endPinchRef: RefObject<() => void>
}): void {
  /** Ends the pinch at the camera it reached, or clears the preview if the view didn't move. */
  const commitPinch = () => {
    const pinch = pinchRef.current
    if (!pinch) return
    pinchRef.current = null
    const [base, overlay] = canvases()
    if (overlay) overlay.style.transform = ''
    const moved = previewTransform(pinch.start, pinch.next, frame.getBoundingClientRect().width) !== ''
    if (moved) moveCamera(pinch.next)
    else if (base) base.style.transform = ''
  }

  /** Aborts the pinch and restores both canvases to where it began. */
  const cancelPinch = () => {
    if (!pinchRef.current) return
    pinchRef.current = null
    for (const canvas of canvases()) if (canvas) canvas.style.transform = ''
  }
  endPinchRef.current = commitPinch

  /**
   * Whether the browser has taken the touches on the frame to scroll, which it says by sending a touchmove that can't
   * be cancelled. No pinch starts until every finger has lifted.
   */
  let scrolling = false
  /** Notes which fingers are on the frame, and holds back any that came down while a stroke is drawn. */
  const noteFingers = (fingers: readonly TouchPoint[]) => {
    fingersRef.current = fingers.map((finger) => finger.identifier)
    if (fingers.length === 0) scrolling = false
    const held = heldRef.current
    for (const id of held) if (!fingersRef.current.includes(id)) held.delete(id)
    if (liveRef.current) for (const id of fingersRef.current) held.add(id)
  }

  const updateActivePinch = (event: TouchEvent, pinch: Pinch, fingers: readonly TouchPoint[]) => {
    if (!event.cancelable) {
      cancelPinch()
      return
    }
    event.preventDefault()
    const first = fingers.find((finger) => finger.identifier === pinch.ids[0])
    const second = fingers.find((finger) => finger.identifier === pinch.ids[1])
    if (!first || !second) return
    const rect = frame.getBoundingClientRect()
    pinch.next = pinchCamera(pinch.start, pinch.from, [first, second], rect)
    const transform = previewTransform(pinch.start, pinch.next, rect.width)
    for (const canvas of canvases()) if (canvas) canvas.style.transform = transform
  }

  /** A pinch starts as its second finger lands, never later, so a hand drifting on the page can't start one. */
  const tryStartPinch = (event: TouchEvent, fingers: readonly TouchPoint[]) => {
    const [first, second] = fingers.filter((finger) => !heldRef.current.has(finger.identifier))
    if (event.type !== 'touchstart' || !first || !second) return
    if (liveRef.current || scrolling || !onCameraRef.current || !event.cancelable) return
    event.preventDefault()
    const start = cameraRef.current
    pinchRef.current = {
      ids: [first.identifier, second.identifier],
      from: [placeOf(first), placeOf(second)],
      start,
      next: start,
    }
  }

  const isPenDown = trackPenDown(frame, signal)

  const onTouch = (event: TouchEvent) => {
    if (isStylusTouch(event, isPenDown())) event.preventDefault()
    const fingers = fingersOf(event.targetTouches)
    noteFingers(fingers)
    if (event.type === 'touchmove' && !event.cancelable) scrolling = true
    if (pinchRef.current) updateActivePinch(event, pinchRef.current, fingers)
    else tryStartPinch(event, fingers)
  }

  /** A pinch ends when one of its two fingers lifts; a third finger coming and going changes nothing. */
  const onTouchEnd = (event: TouchEvent) => {
    const left = fingersOf(event.targetTouches)
    noteFingers(left)
    const pinch = pinchRef.current
    if (!pinch) return
    if (pinch.ids.every((id) => left.some((finger) => finger.identifier === id))) return
    commitPinch()
  }

  frame.addEventListener('touchstart', onTouch, { passive: false, signal })
  frame.addEventListener('touchmove', onTouch, { passive: false, signal })
  frame.addEventListener('touchend', onTouchEnd, { signal })
  frame.addEventListener('touchcancel', onTouchEnd, { signal })
}

/** Attaches wheel zoom/pan and Safari trackpad gesture listeners onto `frame`. */
function bindWheelAndSafariZoom({
  frame,
  liveRef,
  pinchRef,
  fingersRef,
  cameraRef,
  moveCamera,
  signal,
}: GestureBindingContext): void {
  const onWheel = (event: WheelEvent) => {
    if (liveRef.current || pinchRef.current) {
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
    /**
     * On a touch screen Safari sends a pinch as touches too, and the touches decide: whether it pinches, or is left to
     * the browser. Only a trackpad, with no finger on the frame, zooms by gesture events.
     */
    if (!gesture || liveRef.current || fingersRef.current.length > 0) return
    gestureStart ??= cameraRef.current
    const anchor = frameAnchor(frame.getBoundingClientRect(), gesture.clientX, gesture.clientY)
    moveCamera(zoomAround(gestureStart, gesture.scale, anchor))
  }
  const onGestureEnd = (event: Event) => {
    event.preventDefault()
    gestureStart = null
  }

  frame.addEventListener('wheel', onWheel, { passive: false, signal })
  frame.addEventListener('gesturestart', onGestureStart, { signal })
  frame.addEventListener('gesturechange', onGestureChange, { signal })
  frame.addEventListener('gestureend', onGestureEnd, { signal })
}

/**
 * The frame's own listeners, none of them passive, so each can cancel what the browser would do:
 *
 * - iPadOS and Android scroll under a pen unless its touch is cancelled. One finger's touch is left alone, so it scrolls the
 *   column, zoomed or not.
 * - Two fingers on the frame pinch to zoom and move to pan, unless a stroke is being drawn: a palm resting while the
 *   pen writes is a touch. The pinch is shown with a CSS transform on both canvases, and the page is drawn again once
 *   at the new camera when a finger lifts. A second finger that lands after the browser has started scrolling, whose
 *   touchmove can't be cancelled, is left to the browser.
 * - Ctrl or ⌘ with the wheel, or a trackpad pinch, zooms the page, and a plain wheel pans it while zoomed in.
 * - Safari sends a pinch as gesture events, which are always cancelled so Safari never zooms the document here. They
 *   zoom the page only from a trackpad; on a touch screen the touches decide.
 *
 * While a stroke is drawn the camera holds still, as the stroke is drawn through the camera it began with.
 */
function useCanvasGestures({
  frameRef,
  baseRef,
  overlayRef,
  liveRef,
  camera,
  onCamera,
}: {
  frameRef: RefObject<HTMLDivElement | null>
  baseRef: RefObject<HTMLCanvasElement | null>
  overlayRef: RefObject<HTMLCanvasElement | null>
  liveRef: RefObject<Live | null>
  camera: Camera
  onCamera?: (camera: Camera) => void
}) {
  /**
   * The camera as the frame's listeners last moved it, ahead of the next render, so wheel events that come quicker than
   * renders add up.
   */
  const cameraRef = useRef(camera)
  cameraRef.current = camera
  const onCameraRef = useRef(onCamera)
  onCameraRef.current = onCamera
  const pinchRef = useRef<Pinch | null>(null)
  /** The fingers on the frame now, by `identifier`, as the last touch event listed them. */
  const fingersRef = useRef<readonly number[]>([])
  /**
   * The touches that were on the frame while a stroke was drawn. They never pinch, even after the pen lifts between
   * letters: a palm or the side of the hand is a touch.
   */
  const heldRef = useRef(new Set<number>())
  /** Ends a pinch under way where it is: set by the frame's listeners, for a pen that goes down mid-pinch. */
  const endPinchRef = useRef<() => void>(() => {})

  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    const moveCamera = (next: Camera) => {
      const move = onCameraRef.current
      if (!move) return
      cameraRef.current = next
      move(next)
    }
    const listeners = new AbortController()
    const { signal } = listeners
    const gestureContext: GestureBindingContext = {
      frame,
      liveRef,
      pinchRef,
      fingersRef,
      cameraRef,
      moveCamera,
      signal,
    }
    bindTouchPinch({
      ...gestureContext,
      canvases: () => [baseRef.current, overlayRef.current],
      onCameraRef,
      heldRef,
      endPinchRef,
    })
    bindWheelAndSafariZoom(gestureContext)
    return () => {
      listeners.abort()
      pinchRef.current = null
    }
  }, [frameRef, baseRef, overlayRef, liveRef])

  const isPinching = useCallback(() => pinchRef.current !== null, [])
  const holdCurrentFingers = useCallback(() => {
    for (const id of fingersRef.current) heldRef.current.add(id)
  }, [])
  const endPinch = useCallback(() => endPinchRef.current(), [])

  return { cameraRef, isPinching, holdCurrentFingers, endPinch }
}

/**
 * Two fingers moving the page: which two, where they went down, the camera then, and the camera they have moved it to,
 * shown with a CSS transform until they lift.
 */
interface Pinch {
  ids: readonly [number, number]
  from: readonly [TouchPoint, TouchPoint]
  start: Camera
  next: Camera
}

/** A touch's place, kept: a pinch measures each move from where its fingers went down. */
const placeOf = ({ identifier, clientX, clientY }: TouchPoint): TouchPoint => ({ identifier, clientX, clientY })

/**
 * The canvas's size in its own pixels for a page `width` CSS pixels wide that shows `shownHeight` page units of it,
 * sharp on a high-density screen.
 */
function sizeCanvas(canvas: HTMLCanvasElement, width: number, shownHeight: number): number {
  const ratio = window.devicePixelRatio || 1
  const pixels = Math.round(width * ratio)
  const height = Math.round((width * shownHeight * ratio) / PAGE_WIDTH)
  if (canvas.width !== pixels) canvas.width = pixels
  if (canvas.height !== height) canvas.height = height
  return pixels / PAGE_WIDTH
}

/** The points a pointer event carries: every coalesced one where the browser keeps them, else the event itself. */
function pointsOf(event: PointerEvent): PointerEvent[] {
  const coalesced = event.getCoalescedEvents?.() ?? []
  return coalesced.length > 0 ? coalesced : [event]
}

/** Measures the container's width capped at `MAX_PAGE_WIDTH`. */
function useMeasuredWidth(boxRef: RefObject<HTMLDivElement | null>): number {
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box) return
    const measure = () => setWidth(Math.min(MAX_PAGE_WIDTH, box.clientWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [boxRef])
  return width
}

/** Schedules at most one animation-frame redraw of the live overlay canvas per frame. */
function useOverlayDraw({
  overlayRef,
  liveRef,
  width,
  shownHeight,
  pageColor,
}: {
  overlayRef: RefObject<HTMLCanvasElement | null>
  liveRef: RefObject<Live | null>
  width: number
  shownHeight: number
  pageColor: PageColor
}): () => void {
  const frameRequest = useRef(0)
  const drawLive = () => {
    frameRequest.current = 0
    const canvas = overlayRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    const scale = sizeCanvas(canvas, width, shownHeight)
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, canvas.width, canvas.height)
    const live = liveRef.current
    if (!live || live.kind === 'erase') return
    const pixelsPerUnit = setView(context, scale, live.camera)
    drawLiveOverlay(context, live, pixelsPerUnit, pageColor)
  }
  useEffect(() => () => cancelAnimationFrame(frameRequest.current), [])
  return () => {
    if (!frameRequest.current) frameRequest.current = requestAnimationFrame(drawLive)
  }
}

/** Drives pointer down/move/up/cancel for ink drawing, erasing, lassoing, moving, and resizing. */
function useCanvasPointer({
  frameRef,
  liveRef,
  cameraRef,
  mode,
  room,
  fingers,
  strokes,
  selected,
  shownHeight,
  moving,
  setMoving,
  endPinch,
  holdCurrentFingers,
  scheduleDraw,
  callbacks,
}: {
  frameRef: RefObject<HTMLDivElement | null>
  liveRef: RefObject<Live | null>
  cameraRef: RefObject<Camera>
  mode: PointerMode
  room: PageRoom
  fingers: boolean
  strokes: readonly Stroke[]
  selected: readonly Stroke[]
  shownHeight: number
  moving: boolean
  setMoving: (moving: boolean) => void
  endPinch: () => void
  holdCurrentFingers: () => void
  scheduleDraw: () => void
  callbacks: CanvasPointerCallbacks
}) {
  /** Whether a finger is what the pointer down is, which a pen takes over from. */
  const byFinger = useRef(false)

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDrawingPointer(event, fingers) || (mode.kind === 'ink' && isFull(room))) return
    const takesOver = event.pointerType === 'pen' && byFinger.current
    if (liveRef.current && !takesOver) return
    /** The selection's bar has buttons of its own. */
    if (event.target instanceof Element && event.target.closest('[data-selection-bar]')) return
    /**
     * A pen's default is cancelled so it never scrolls or selects. With the Select tool a mouse's is too, so pressing
     * on the page leaves focus on the selection's box, where the keyboard works on it.
     */
    if (event.pointerType === 'pen' || mode.kind === 'select') event.preventDefault()
    if (event.pointerType === 'pen') callbacks.onPen?.()
    if (liveRef.current?.kind === 'erase') callbacks.onEraseDropped?.()
    setMoving(false)
    byFinger.current = event.pointerType === 'touch'
    /** The pen wins: a pinch under way ends where it is, and the pen draws through the camera it reached. */
    endPinch()
    holdCurrentFingers()
    const target = event.currentTarget
    try {
      target.setPointerCapture(event.pointerId)
    } catch {
      /** The pointer is already gone (lifted before this ran); its events end the stroke as they would anyway. */
    }
    const rect = (frameRef.current ?? target).getBoundingClientRect()
    const box = { left: rect.left, top: rect.top, width: rect.width, shownHeight }
    /** The camera a wheel moved to may not be rendered yet, and the pen draws where the page now is. */
    const camera = cameraRef.current
    const point = toPagePoint(event, box, camera)
    const live = startLive({ mode, event, box, camera, selected, point })
    liveRef.current = live
    if (live.kind === 'draw') scheduleDraw()
    else if (live.kind === 'erase') callbacks.onErase([point[0], point[1]])
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const live = liveRef.current
    if (!live || live.pointerId !== event.pointerId) return
    const stepContext: StepLiveContext = {
      room,
      moving,
      onErase: callbacks.onErase,
      onStartMoving: () => setMoving(true),
    }
    for (const point of pointsOf(event.nativeEvent)) {
      const pagePoint = toPagePoint(point, live.box, live.camera)
      if (!stepLive(live, pagePoint, stepContext)) break
    }
    if (live.kind !== 'erase') scheduleDraw()
  }

  const endPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const live = liveRef.current
    if (!live || live.pointerId !== event.pointerId) return
    liveRef.current = null
    commitLive(live, { strokes, callbacks, scheduleDraw, setMoving })
  }

  return { onPointerDown, onPointerMove, endPointer }
}

interface PageCanvasProps extends CanvasPointerCallbacks {
  /** The page's accessible name, such as "Page 2 of 5"; "Note page" without one. */
  label?: string
  strokes: readonly Stroke[]
  /** What the page is ruled with: the grid by default. */
  template?: PageTemplate
  pageColor: PageColor
  /** What the pen or the mouse does: draw in an ink, erase, or select. */
  mode: PointerMode
  /** How much more ink the page can take: a stroke ends where it runs out, and none starts on a full page. */
  room?: PageRoom
  /** The part of the page the frame shows: the whole page by default. */
  camera?: Camera
  /** How much of the page shows from its top, in page units: the whole page by default. */
  shownHeight?: number
  /** Whether the first finger down draws, rather than scrolls. */
  fingers?: boolean
  /** The strokes of this page that are selected, which a drag inside their box moves. */
  selected?: readonly Stroke[]
  /** Called with the camera a wheel or a pinch moved to. Without it, the page doesn't zoom. */
  onCamera?: (camera: Camera) => void
  /** What to draw over the frame, given its size and camera. */
  overlay?: (view: FrameView) => ReactNode
}

/**
 * The page a note is drawn on: the committed strokes on one canvas, redrawn only when they change or the camera moves,
 * and the stroke being drawn on an overlay above it, redrawn once a frame. Both canvases stay the frame's size and show
 * the part of the page `camera` shows, drawn sharply at its zoom, so zooming in takes no more canvas memory. A pen or a
 * mouse draws, erases or selects, as `mode` says, through the camera; one finger scrolls and never draws; two fingers
 * pinch and pan, unless the pen is drawing. With `fingers`, the first finger down draws as a mouse does, and a pen that
 * goes down takes over from it, dropping what it drew, as a palm may land before the pen.
 *
 * With the Select tool, a pen or a mouse going down outside the selection's box draws a lasso, dashed on the overlay,
 * and lifting selects what it went round; a tap that doesn't move clears the selection. Going down inside the box moves
 * the selected strokes: they leave the page's canvas and are drawn moved on the overlay until the pointer lifts, which
 * makes one move. Going down on what `overlay` marks `data-selection-resize`, the box's handle, resizes them the same
 * way, about the box's top left. What `overlay` draws, such as the selection's box and bar, sits over the frame,
 * outside its image.
 */
export function PageCanvas({
  label,
  strokes,
  template = DEFAULT_TEMPLATE,
  pageColor,
  mode,
  room = FULL_ROOM,
  camera = FIT,
  shownHeight = PAGE_HEIGHT,
  fingers = false,
  selected = NO_STROKES,
  onCamera,
  onStrokes,
  onErase,
  onEraseDropped,
  onSelect,
  onMove,
  onResize,
  onPen,
  overlay,
}: PageCanvasProps) {
  const { t } = useLingui()
  const boxRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const baseRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const liveRef = useRef<Live | null>(null)
  const width = useMeasuredWidth(boxRef)
  /** Whether the selected strokes are being moved, so the page's canvas leaves them out. */
  const [moving, setMoving] = useState(false)
  const { cameraRef, isPinching, holdCurrentFingers, endPinch } = useCanvasGestures({
    frameRef,
    baseRef,
    overlayRef,
    liveRef,
    camera,
    onCamera,
  })

  /**
   * The strokes the page's canvas draws: all of them, but those being moved or resized, which the overlay draws. The
   * selection counts only while it moves, so a page is drawn again only when its strokes or its view change.
   */
  const lifted = moving ? selected : NO_STROKES
  const shown = useMemo(() => {
    if (lifted.length === 0) return strokes
    const away = new Set(lifted)
    return strokes.filter((stroke) => !away.has(stroke))
  }, [strokes, lifted])

  useEffect(() => {
    const canvas = baseRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context || width === 0) return
    const scale = sizeCanvas(canvas, width, shownHeight)
    renderPage(context, notePageOf(shown, template), { pageColor, scale, camera })
    /** A pinch that ended is shown with a transform until the page is drawn at its camera, which is now. */
    if (!isPinching()) canvas.style.transform = ''
  }, [shown, template, pageColor, width, shownHeight, camera, isPinching])

  const scheduleDraw = useOverlayDraw({ overlayRef, liveRef, width, shownHeight, pageColor })
  const { onPointerDown, onPointerMove, endPointer } = useCanvasPointer({
    frameRef,
    liveRef,
    cameraRef,
    mode,
    room,
    fingers,
    strokes,
    selected,
    shownHeight,
    moving,
    setMoving,
    endPinch,
    holdCurrentFingers,
    scheduleDraw,
    callbacks: { onPen, onStrokes, onErase, onEraseDropped, onSelect, onMove, onResize },
  })

  const height = (width * shownHeight) / PAGE_WIDTH
  const cursor = MODE_CURSOR[mode.kind]
  /**
   * The pointer's handlers are on a box round the frame and what is drawn over it, so a drag that starts on the
   * selection's handle reaches them too. The frame keeps its own touch and wheel listeners.
   */
  return (
    <div ref={boxRef} className="w-full">
      <div
        className="mx-auto"
        style={{ position: 'relative', width, height }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
      >
        <div
          ref={frameRef}
          role="img"
          aria-label={label ?? t`Note page`}
          data-testid="note-page"
          data-strokes={strokes.length}
          className="relative overflow-hidden rounded-sm shadow-[0_1px_3px_rgb(0_0_0/0.18)]"
          style={{ width, height, cursor, ...CLIPPED, ...NO_SELECTION, ...(fingers ? FINGERS_DRAW : {}) }}
          onContextMenu={(event) => event.preventDefault()}
        >
          <canvas ref={baseRef} className="absolute inset-0 size-full" style={FROM_TOP_LEFT} aria-hidden />
          <canvas
            ref={overlayRef}
            className="pointer-events-none absolute inset-0 size-full"
            style={FROM_TOP_LEFT}
            aria-hidden
          />
        </div>
        {width > 0 && overlay?.({ width, height, camera, busy: moving })}
      </div>
    </div>
  )
}
