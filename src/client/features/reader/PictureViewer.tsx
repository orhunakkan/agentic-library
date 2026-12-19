import { Trans, useLingui } from '@lingui/react/macro'
import { X, ZoomIn, ZoomOut } from 'lucide-react'
import { type PointerEvent as ReactPointerEvent, type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { isPlainClick } from '~/client/components/AppLink'
import {
  type Camera,
  clampCamera,
  FIT,
  MIN_ZOOM,
  panBy,
  ZOOM_STEP,
  zoomAround,
} from '~/client/features/notes/canvas/camera'
import { frameAnchor, gestureOf, pinchCamera, wheelCamera } from '~/client/features/notes/canvas/gestures'
import { cn } from '~/client/lib/cn'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { clickCamera, fitSize, keyCamera, type PictureSpace, pictureSpace, pictureStyle } from './picture-zoom'

export interface OpenPicture {
  src: string
  alt: string
  caption: string
  link: HTMLAnchorElement
}

export function usePictureLinks(area: RefObject<HTMLElement | null>) {
  const [picture, setPicture] = useState<OpenPicture | null>(null)
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || !isPlainClick(event)) return
      const link = (event.target as Element | null)?.closest?.('[data-highlight-root] figure > a')
      const img = link?.querySelector('img')
      if (!(link instanceof HTMLAnchorElement) || !img || !area.current?.contains(link)) return
      event.preventDefault()
      setPicture({
        src: img.currentSrc || img.src,
        alt: img.alt,
        caption: link.parentElement?.querySelector('figcaption')?.textContent?.trim() ?? '',
        link,
      })
    }
    document.addEventListener('click', onClick)
    return () => document.removeEventListener('click', onClick)
  }, [area])
  const close = useCallback(() => setPicture(null), [])
  return { picture, close }
}

/** How far, in CSS pixels, a pointer can move before lifting and still count as a click. */
const CLICK_SLOP = 6
/** The least height kept for the caption under the picture, with the gap above it. */
const CAPTION_REM = 4.5
/** How long the zoom level holds still before it is said, so a pinch or the wheel isn't read out at every step. */
const ANNOUNCE_DELAY_MS = 300

/** A point on the screen, in CSS pixels. */
interface ScreenPoint {
  clientX: number
  clientY: number
}

/**
 * The pointers on the picture while a gesture runs. One pointer is a `press` until it moves `CLICK_SLOP` pixels from
 * `last`, where it went down, then a `drag` while zoomed in or `moved` at fit; a drag pans from `last`, where it was
 * at its last move. Two or more are a `pinch` of the first two, from `pinchFrom` and `pinchStart`: where they were,
 * and the camera, when the second went down or a third lifted.
 */
interface PointerGesture {
  points: Map<number, ScreenPoint>
  mode: 'press' | 'drag' | 'moved' | 'pinch'
  last: ScreenPoint
  pinchStart: Camera
  pinchFrom: readonly [ScreenPoint, ScreenPoint] | null
}

const ROUND_BUTTON =
  'grid size-11 place-items-center rounded-full text-white transition hover:bg-black/80 focus-visible:outline-2 focus-visible:outline-white eink:size-12'
const ZOOM_BUTTON = `${ROUND_BUTTON} aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-transparent`

const px = (value: string) => Number.parseFloat(value) || 0

/**
 * The picture's space: its natural size scaled down to fit the content box of `area`, the flex container around it,
 * less the room `caption` takes with the gap above it, never less than 4.5rem. Null until the picture has loaded or
 * failed to.
 */
function measureSpace(img: HTMLImageElement, area: HTMLElement, caption: HTMLElement | null): PictureSpace | null {
  if (!img.complete) return null
  const style = getComputedStyle(area)
  const rem = px(getComputedStyle(document.documentElement).fontSize) || 16
  const captionRoom = caption ? Math.max(CAPTION_REM * rem, caption.offsetHeight + px(style.rowGap)) : 0
  const available = {
    w: area.clientWidth - px(style.paddingLeft) - px(style.paddingRight),
    h: area.clientHeight - px(style.paddingTop) - px(style.paddingBottom) - captionRoom,
  }
  const natural = { w: img.naturalWidth, h: img.naturalHeight }
  return pictureSpace(fitSize(natural, available), natural)
}

function frameCursor({ zoomed, dragging }: { zoomed: boolean; dragging: boolean }): string {
  if (!zoomed) return 'cursor-zoom-in'
  return dragging ? 'cursor-grabbing' : 'cursor-grab'
}

/** Handles Ctrl/⌘-wheel zoom and Safari trackpad pinch gestures on the dialog so the document never zooms under it. */
function useWheelAndSafariZoom({
  dialog,
  frame,
  picture,
  spaceRef,
  cameraRef,
  gesture,
  setCamera,
}: {
  dialog: RefObject<HTMLDialogElement | null>
  frame: RefObject<HTMLDivElement | null>
  picture: OpenPicture | null
  spaceRef: RefObject<PictureSpace | null>
  cameraRef: RefObject<Camera>
  gesture: RefObject<PointerGesture | null>
  setCamera: (next: Camera) => void
}) {
  useEffect(() => {
    const el = dialog.current
    if (!el || !picture) return
    const frameRect = () => frame.current?.getBoundingClientRect()
    const onWheel = (event: WheelEvent) => {
      const rect = frameRect()
      const current = spaceRef.current
      if (!rect || !current) {
        if (event.ctrlKey || event.metaKey) event.preventDefault()
        return
      }
      const next = wheelCamera(cameraRef.current, event, rect, current)
      if (!next) return
      event.preventDefault()
      setCamera(next)
    }
    let gestureStart: Camera | null = null
    const onGestureStart = (event: Event) => {
      event.preventDefault()
      gestureStart = gesture.current ? null : cameraRef.current
    }
    const onGestureChange = (event: Event) => {
      event.preventDefault()
      const scaled = gestureOf(event)
      const rect = frameRect()
      const current = spaceRef.current
      if (!gestureStart || gesture.current || !scaled || !rect || !current) return
      const anchor = frameAnchor(rect, scaled.clientX, scaled.clientY)
      setCamera(zoomAround(gestureStart, scaled.scale, anchor, current))
    }
    const onGestureEnd = (event: Event) => {
      event.preventDefault()
      gestureStart = null
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('gesturestart', onGestureStart)
    el.addEventListener('gesturechange', onGestureChange)
    el.addEventListener('gestureend', onGestureEnd)
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('gesturestart', onGestureStart)
      el.removeEventListener('gesturechange', onGestureChange)
      el.removeEventListener('gestureend', onGestureEnd)
    }
  }, [dialog, frame, picture, spaceRef, cameraRef, gesture, setCamera])
}

function usePictureGestures({
  dialog,
  frame,
  picture,
  space,
  spaceRef,
  cameraRef,
  setCamera,
  setDragging,
}: {
  dialog: RefObject<HTMLDialogElement | null>
  frame: RefObject<HTMLDivElement | null>
  picture: OpenPicture | null
  space: PictureSpace | null
  spaceRef: RefObject<PictureSpace | null>
  cameraRef: RefObject<Camera>
  setCamera: (next: Camera) => void
  setDragging: (dragging: boolean) => void
}) {
  const gesture = useRef<PointerGesture | null>(null)
  const resetGesture = useCallback(() => {
    gesture.current = null
  }, [])

  useWheelAndSafariZoom({ dialog, frame, picture, spaceRef, cameraRef, gesture, setCamera })

  /** Starts a pinch of the first two pointers down, from where they are now. */
  const beginPinch = (running: PointerGesture) => {
    const [first, second] = running.points.values()
    if (!first || !second) return
    running.mode = 'pinch'
    running.pinchStart = cameraRef.current
    running.pinchFrom = [first, second]
    setDragging(false)
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    /** A Ctrl-click on a Mac opens the context menu, so only a plain press of the main button counts. */
    if (!space || (event.pointerType === 'mouse' && (event.button !== 0 || event.ctrlKey))) return
    const point = { clientX: event.clientX, clientY: event.clientY }
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      /** A pointer the browser doesn't count as active can't be captured; the gesture still follows it here. */
    }
    const running = gesture.current
    if (!running) {
      gesture.current = {
        points: new Map([[event.pointerId, point]]),
        mode: 'press',
        last: point,
        pinchStart: cameraRef.current,
        pinchFrom: null,
      }
      return
    }
    running.points.set(event.pointerId, point)
    if (running.mode !== 'pinch') beginPinch(running)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const running = gesture.current
    const rect = frame.current?.getBoundingClientRect()
    if (!running || !rect || !space || !running.points.has(event.pointerId)) return
    const point = { clientX: event.clientX, clientY: event.clientY }
    running.points.set(event.pointerId, point)
    if (running.mode === 'pinch') {
      const [first, second] = running.points.values()
      if (first && second && running.pinchFrom) {
        setCamera(pinchCamera(running.pinchStart, running.pinchFrom, [first, second], rect, space))
      }
      return
    }
    const dx = point.clientX - running.last.clientX
    const dy = point.clientY - running.last.clientY
    if (running.mode === 'press' && Math.hypot(dx, dy) >= CLICK_SLOP) {
      running.mode = cameraRef.current.zoom > MIN_ZOOM ? 'drag' : 'moved'
      setDragging(running.mode === 'drag')
    }
    if (running.mode !== 'drag') return
    /** Each move pans from the camera as it is, so a zoom by the keys or the wheel mid-drag stays. */
    const unitsPerPixel = space.width / (rect.width * cameraRef.current.zoom)
    running.last = point
    setCamera(panBy(cameraRef.current, -dx * unitsPerPixel, -dy * unitsPerPixel, space))
  }

  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const running = gesture.current
    if (!running?.points.has(event.pointerId)) return
    running.points.delete(event.pointerId)
    const rect = frame.current?.getBoundingClientRect()
    if (event.type === 'pointerup' && running.mode === 'press' && rect && space) {
      setCamera(clickCamera(cameraRef.current, frameAnchor(rect, event.clientX, event.clientY), space))
    }
    const [left] = running.points.values()
    if (!left) {
      gesture.current = null
      setDragging(false)
    } else if (running.points.size >= 2) {
      beginPinch(running)
    } else if (running.mode === 'pinch') {
      /** The finger left after a pinch drags on from where it is, so the picture doesn't jump. */
      running.mode = 'drag'
      running.last = left
      setDragging(cameraRef.current.zoom > MIN_ZOOM)
    }
  }

  return { onPointerDown, onPointerMove, onPointerEnd, resetGesture }
}

function PictureZoomControls({
  camera,
  space,
  setCamera,
}: {
  camera: Camera
  space: PictureSpace | null
  setCamera: (next: Camera) => void
}) {
  const { t, i18n } = useLingui()
  const level = new Intl.NumberFormat(intlLocale(i18n.locale), { style: 'percent' }).format(
    Math.round(camera.zoom * 100) / 100,
  )
  const [announced, setAnnounced] = useState(level)
  useEffect(() => {
    const timer = setTimeout(() => setAnnounced(level), ANNOUNCE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [level])
  const atLeast = camera.zoom <= MIN_ZOOM
  const atMost = !space || camera.zoom >= space.maxZoom
  const zoomBy = (factor: number) => {
    if (space) setCamera(zoomAround(camera, factor, [0.5, 0.5], space))
  }

  return (
    <fieldset
      aria-label={t`Zoom the picture`}
      className="fixed bottom-3 left-1/2 m-0 flex -translate-x-1/2 items-center gap-1 rounded-full border-0 bg-black/60 p-0"
      data-testid="reader-picture-zoom"
    >
      <button
        type="button"
        aria-label={t`Zoom out of the picture`}
        title={t`Zoom out`}
        className={ZOOM_BUTTON}
        aria-disabled={atLeast}
        onClick={() => {
          if (!atLeast) zoomBy(1 / ZOOM_STEP)
        }}
        data-testid="reader-picture-zoom-out"
      >
        <ZoomOut className="size-5" aria-hidden />
      </button>
      <button
        type="button"
        aria-label={t`${level}, fit the picture`}
        title={t`Fit the picture`}
        className="h-11 min-w-16 rounded-full px-2 text-[0.875rem] font-medium tabular-nums text-white transition hover:bg-black/80 focus-visible:outline-2 focus-visible:outline-white eink:h-12"
        onClick={() => setCamera(FIT)}
        data-testid="reader-picture-zoom-level"
      >
        {level}
      </button>
      <button
        type="button"
        aria-label={t`Zoom in on the picture`}
        title={t`Zoom in`}
        className={ZOOM_BUTTON}
        aria-disabled={atMost}
        onClick={() => {
          if (!atMost) zoomBy(ZOOM_STEP)
        }}
        data-testid="reader-picture-zoom-in"
      >
        <ZoomIn className="size-5" aria-hidden />
      </button>
      <span role="status" className="sr-only" data-testid="reader-picture-zoom-status">
        <Trans>Picture at {announced}</Trans>
      </span>
    </fieldset>
  )
}

/** Tracks the picture's fitted space on load and window resize, scaling the camera to preserve zoom and view place. */
function usePictureSpace({
  picture,
  image,
  area,
  captionRef,
  cameraRef,
  setCamera,
}: {
  picture: OpenPicture | null
  image: RefObject<HTMLImageElement | null>
  area: RefObject<HTMLDivElement | null>
  captionRef: RefObject<HTMLParagraphElement | null>
  cameraRef: RefObject<Camera>
  setCamera: (next: Camera) => void
}) {
  const [space, setSpaceState] = useState<PictureSpace | null>(null)
  const spaceRef = useRef(space)
  const setSpace = useCallback((next: PictureSpace | null) => {
    spaceRef.current = next
    setSpaceState(next)
  }, [])

  const measure = useCallback(() => {
    const img = image.current
    const box = area.current
    if (!img || !box) return
    const next = measureSpace(img, box, captionRef.current)
    if (!next) return
    const was = spaceRef.current
    setSpace(next)
    if (!was) return
    const scale = next.width / was.width
    const { zoom, x, y } = cameraRef.current
    setCamera(clampCamera({ zoom, x: x * scale, y: y * scale }, next))
  }, [image, area, captionRef, cameraRef, setCamera, setSpace])

  useEffect(() => {
    if (!picture) return
    /** A picture already in the cache may have loaded before React saw it. */
    if (image.current?.complete) measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [picture, image, measure])

  return { space, spaceRef, setSpace, measure }
}

/**
 * A book's picture, full screen in a modal dialog, with the notes' camera: two fingers pinch it, one finger or the
 * mouse drags it while zoomed in, Ctrl or ⌘ with the wheel or a trackpad pinch zooms around the pointer, and a click
 * toggles fit and the picture's actual size. `+`, `-`, `0` and the arrows zoom and pan, and Zoom out, the level and
 * Zoom in sit at the bottom, with the level said politely once it settles. Escape, Close and a click on the backdrop
 * close it, and focus goes back to the link.
 */
export function PictureViewer({ picture, onClose }: { picture: OpenPicture | null; onClose: () => void }) {
  const { t } = useLingui()
  const dialog = useRef<HTMLDialogElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const captionRef = useRef<HTMLParagraphElement>(null)
  const [camera, setCameraState] = useState<Camera>(FIT)
  const [dragging, setDragging] = useState(false)

  /** The wheel and gesture listeners and `measure` outlive a render, so they read the camera and space from refs. */
  const cameraRef = useRef(camera)
  /** Whether the last press began on the backdrop, so a drag that ends there doesn't close the viewer. */
  const pressOnBackdrop = useRef(false)
  const setCamera = useCallback((next: Camera) => {
    cameraRef.current = next
    setCameraState(next)
  }, [])

  const { space, spaceRef, setSpace, measure } = usePictureSpace({
    picture,
    image,
    area,
    captionRef,
    cameraRef,
    setCamera,
  })

  const { onPointerDown, onPointerMove, onPointerEnd, resetGesture } = usePictureGestures({
    dialog,
    frame,
    picture,
    space,
    spaceRef,
    cameraRef,
    setCamera,
    setDragging,
  })

  useEffect(() => {
    const el = dialog.current
    if (!el || !picture) return
    if (!el.open) el.showModal()
    const link = picture.link
    return () => {
      if (el.open) el.close()
      if (link.isConnected) link.focus({ preventScroll: true })
      /** The next picture opens at fit, measured afresh. */
      setCamera(FIT)
      setSpace(null)
      setDragging(false)
      resetGesture()
    }
  }, [picture, setCamera, setSpace, resetGesture])

  const zoomed = camera.zoom > MIN_ZOOM
  const label = picture?.caption || picture?.alt || t`Picture`
  return (
    <dialog
      ref={dialog}
      data-testid="reader-picture-viewer"
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (!space || event.ctrlKey || event.metaKey || event.altKey) return
        const next = keyCamera(event.key, camera, space)
        if (!next) return
        event.preventDefault()
        setCamera(next)
      }}
      className="picture-viewer fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-black/92 p-0 text-white backdrop:bg-transparent"
    >
      {picture && (
        // biome-ignore lint/a11y/noStaticElementInteractions: the backdrop around the picture; Esc and Close are the keyboard's way out.
        <div
          ref={area}
          className="flex h-full w-full touch-none flex-col items-center justify-center gap-3 overflow-hidden p-4 pb-18"
          onPointerDown={(event) => {
            pressOnBackdrop.current = event.target === event.currentTarget
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget && pressOnBackdrop.current) onClose()
            pressOnBackdrop.current = false
          }}
          role="presentation"
        >
          <div
            ref={frame}
            data-testid="reader-picture-frame"
            className={cn(
              'relative shrink-0 touch-none overflow-visible',
              !space && 'invisible',
              frameCursor({ zoomed, dragging }),
            )}
            style={space ? { width: space.width, height: space.height } : undefined}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            onLostPointerCapture={onPointerEnd}
          >
            <img
              ref={image}
              data-testid="reader-picture-image"
              src={picture.src}
              alt={picture.alt}
              draggable={false}
              onLoad={measure}
              onError={measure}
              className="absolute top-0 left-0 block max-w-none object-contain select-none"
              style={space ? pictureStyle(camera, space) : undefined}
            />
          </div>
          {picture.caption && (
            <p
              ref={captionRef}
              className={cn(
                'max-h-[30vh] max-w-[40em] shrink-0 touch-pan-y overflow-auto text-center font-sans text-[0.875rem] leading-relaxed text-white',
                zoomed && 'invisible',
              )}
            >
              {picture.caption}
            </p>
          )}
        </div>
      )}
      <button
        type="button"
        data-testid="reader-picture-close"
        aria-label={t`Close picture`}
        onClick={onClose}
        className={cn('fixed top-3 right-3 bg-black/60', ROUND_BUTTON)}
      >
        <X className="size-5" aria-hidden />
      </button>
      {picture && <PictureZoomControls camera={camera} space={space} setCamera={setCamera} />}
    </dialog>
  )
}
