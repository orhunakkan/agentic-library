import { Trans, useLingui } from '@lingui/react/macro'
import { ZoomIn, ZoomOut } from 'lucide-react'
import { type ComponentProps, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { Notice } from '~/client/features/account/ui'
import { cn } from '~/client/lib/cn'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { MAX_POINTS_PER_PAGE, MAX_STROKES_PER_PAGE } from '~/shared/notes/limits'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import { type Camera, FIT, MAX_ZOOM, MIN_ZOOM, ZOOM_STEP, zoomAround } from './canvas/camera'
import { MAX_PAGE_WIDTH, PageCanvas } from './PageCanvas'
import { isFull } from './room'

/** The stand-in's size is the page's: inline, as the canvas's own size is, since the scroll position depends on it. */
const PLACEHOLDER_SIZE = { aspectRatio: `${PAGE_WIDTH} / ${PAGE_HEIGHT}`, maxWidth: MAX_PAGE_WIDTH }

const ZOOM_BUTTON =
  'inline-flex size-9 items-center justify-center rounded-full text-muted transition hover:bg-panel hover:text-ink aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-transparent'

/**
 * A page's zoom: Zoom out, the level as a button that fits the page again, and Zoom in, each step around the middle of
 * the frame. The level's name starts with the level it shows, so a voice command can say it. At a limit, Zoom in or
 * Zoom out is marked disabled but stays focusable, so a keyboard pressing it isn't dropped to the top of the page, and
 * the new level is said politely after each change.
 */
function ZoomGroup({
  number,
  camera,
  onCamera,
  ownLine,
}: {
  number: number
  camera: Camera
  onCamera: (camera: Camera) => void
  /** Whether the group takes a line of its own under the caption, as in the narrow panel beside the reader. */
  ownLine: boolean
}) {
  const { t, i18n } = useLingui()
  const level = new Intl.NumberFormat(intlLocale(i18n.locale), { style: 'percent' }).format(
    Math.round(camera.zoom * 100) / 100,
  )
  const zoom = (factor: number) => onCamera(zoomAround(camera, factor, [0.5, 0.5]))
  const atLeast = camera.zoom <= MIN_ZOOM
  const atMost = camera.zoom >= MAX_ZOOM
  return (
    <fieldset
      aria-label={t`Zoom page ${number}`}
      className={cn('m-0 flex min-w-0 items-center gap-1 border-0 p-0', ownLine && 'order-last w-full justify-end')}
      data-testid="note-zoom"
    >
      <button
        type="button"
        aria-label={t`Zoom out of page ${number}`}
        title={t`Zoom out`}
        className={ZOOM_BUTTON}
        aria-disabled={atLeast}
        onClick={() => {
          if (!atLeast) zoom(1 / ZOOM_STEP)
        }}
        data-testid="note-zoom-out"
      >
        <ZoomOut className="size-[18px]" aria-hidden />
      </button>
      <button
        type="button"
        aria-label={t`${level}, fit page ${number}`}
        title={t`Fit the page`}
        className="h-9 min-w-14 rounded-full px-2 text-[13.5px] font-medium tabular-nums text-muted transition hover:bg-panel hover:text-ink"
        onClick={() => onCamera(FIT)}
        data-testid="note-zoom-level"
      >
        {level}
      </button>
      <button
        type="button"
        aria-label={t`Zoom in on page ${number}`}
        title={t`Zoom in`}
        className={ZOOM_BUTTON}
        aria-disabled={atMost}
        onClick={() => {
          if (!atMost) zoom(ZOOM_STEP)
        }}
        data-testid="note-zoom-in"
      >
        <ZoomIn className="size-[18px]" aria-hidden />
      </button>
      <span role="status" className="sr-only" data-testid="note-zoom-status">
        <Trans>
          Page {number} at {level}
        </Trans>
      </span>
    </fieldset>
  )
}

/**
 * One page of a note in the editor's column: its caption with its zoom, a notice once it is full or for `notice`, and
 * its canvas. The canvas is mounted only while the page is within one screen of the viewport, and an empty box of the
 * same size stands in for it otherwise: each page is two canvases up to 900 CSS pixels wide, so fifty mounted at once
 * would take gigabytes of canvas memory on a high-density screen. The slot itself stays mounted, so the page keeps its
 * zoom while the note is open. Zoom is a view of the note, never saved. A page with a text shows it under the canvas,
 * with a Text toggle in the caption that hides and shows it.
 */
export function PageSlot({
  id,
  number,
  total,
  nearAtFirst,
  actions,
  layout = 'page',
  notice,
  text,
  hasText = false,
  canvas,
}: {
  id: string
  /** The page's place in the note, from 1. */
  number: number
  total: number
  /** Whether to mount the canvas before the page is first measured: the first page is, so it shows at once. */
  nearAtFirst: boolean
  /** What sits beside the caption, such as the page's menu. */
  actions?: ReactNode
  /** `panel` beside the reader, where the zoom takes a line of its own. */
  layout?: 'page' | 'panel'
  /** A notice of the editor's own about this page, such as a paste refused for want of room. */
  notice?: ReactNode
  /** The page's text, shown under it, or the offer to type one; nothing when the page offers neither. */
  text?: ReactNode
  /** Whether `text` is a text, which can be hidden, rather than the offer. */
  hasText?: boolean
  canvas: Omit<ComponentProps<typeof PageCanvas>, 'label' | 'camera' | 'onCamera'>
}) {
  const { t, i18n } = useLingui()
  const slotRef = useRef<HTMLElement>(null)
  const [near, setNear] = useState(nearAtFirst)
  const [camera, setCamera] = useState(FIT)
  const [textShown, setTextShown] = useState(true)
  const textId = useId()
  useEffect(() => {
    const slot = slotRef.current
    if (!slot) return
    const observer = new IntersectionObserver((entries) => setNear(entries.some((entry) => entry.isIntersecting)), {
      rootMargin: '100% 0px',
    })
    observer.observe(slot)
    return () => observer.disconnect()
  }, [])

  /**
   * A new note's first page gets its id in a state initialiser, so the server draws it with one and the browser chooses
   * another. Hydrating leaves the attribute as the server wrote it, and the editor finds a page to show by it.
   */
  useEffect(() => slotRef.current?.setAttribute('data-page-id', id), [id])

  const label = t`Page ${number} of ${total}`
  const count = (n: number) => n.toLocaleString(intlLocale(i18n.locale))
  const strokes = count(MAX_STROKES_PER_PAGE)
  const points = count(MAX_POINTS_PER_PAGE)
  const full = canvas.room !== undefined && isFull(canvas.room)
  return (
    <section ref={slotRef} aria-label={t`Page ${number}`} data-page-id={id} tabIndex={-1} className="outline-none">
      <div className="mx-auto mb-2 flex max-w-[900px] flex-wrap items-center justify-end gap-x-3 gap-y-1">
        <p className="mr-auto text-[13.5px] font-medium text-muted" data-testid="note-page-caption">
          <Trans>Page {number}</Trans>
        </p>
        {text && hasText && (
          <button
            type="button"
            aria-expanded={textShown}
            aria-controls={textId}
            aria-label={t`Text of page ${number}`}
            onClick={() => setTextShown((shown) => !shown)}
            className="h-9 rounded-full px-3 text-[13.5px] font-medium text-muted transition hover:bg-panel hover:text-ink aria-expanded:text-ink"
            data-testid="note-page-text-toggle"
          >
            {t`Text`}
          </button>
        )}
        <ZoomGroup number={number} camera={camera} onCamera={setCamera} ownLine={layout === 'panel'} />
        {actions}
      </div>
      {full && (
        <Notice kind="warning" data-testid="note-full">
          <Trans>
            Page {number} is full: a page holds up to {strokes} strokes and {points} points. Erase something, or add a
            page to keep writing.
          </Trans>
        </Notice>
      )}
      {notice}
      {near ? (
        <PageCanvas label={label} {...canvas} camera={camera} onCamera={setCamera} />
      ) : (
        <div
          aria-hidden
          data-testid="note-page-placeholder"
          className="mx-auto w-full rounded-sm bg-panel/60"
          style={PLACEHOLDER_SIZE}
        />
      )}
      {text && <div id={textId}>{(textShown || !hasText) && text}</div>}
    </section>
  )
}
