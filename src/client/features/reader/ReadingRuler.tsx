import { useEffect, useState } from 'react'
import { cn } from '~/client/lib/cn'
import { useMediaQuery } from '~/client/lib/use-media-query'
import { rulerBand } from './reading-aids'

/** The part of the window the reader's bars leave free, in viewport pixels. */
export interface FreeBand {
  top: number
  bottom: number
}

/** How far down the free band the ruler holds on a touch screen, where the text is scrolled through it. */
const TOUCH_AT = 0.38

/** Matches a device with a mouse, whose pointer the ruler follows. */
export const MOUSE_QUERY = '(hover: hover) and (pointer: fine)'

const PANE =
  'absolute bg-r-page/80 eink:bg-transparent eink:border-r-ink forced-colors:bg-transparent forced-colors:border-[CanvasText]'

/**
 * The reading ruler: a clear band about a line and a half tall across the window, with the page above and below it
 * dimmed, to keep one's place in the text. With a mouse it follows the pointer's height; on a touch screen it holds
 * still 38% down the free band, and the reader scrolls the text through it. It takes no clicks or touches, so the text
 * under it stays clickable and selectable. On an e-ink display, and under forced colours, where a dimmed fill would be
 * grey or lost, each pane draws a 2px edge at the band instead.
 *
 * Over vertical text the band stands upright across the window's height, with the page on both sides of it dimmed, and
 * follows the pointer sideways. On a touch screen it then doesn't show, as no text scrolls through it.
 */
export function ReadingRuler({
  band,
  lineHeight,
  vertical = false,
}: {
  band: () => FreeBand
  /** The book's line height in pixels: its type size times its line spacing. */
  lineHeight: number
  vertical?: boolean
}) {
  const mouse = useMediaQuery(MOUSE_QUERY)
  const [clear, setClear] = useState<FreeBand | null>(null)

  useEffect(() => {
    /** The pointer's place along the way the lines follow one another, once it has moved. */
    let pointer: number | null = null
    const place = () => {
      const free = vertical ? { top: 0, bottom: window.innerWidth } : band()
      const start = vertical ? 1 - TOUCH_AT : TOUCH_AT
      const at = mouse && pointer !== null ? pointer : free.top + start * (free.bottom - free.top)
      const next = rulerBand(at, lineHeight, free)
      setClear((current) => (current?.top === next.top && current.bottom === next.bottom ? current : next))
    }
    const onPointer = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return
      pointer = vertical ? event.clientX : event.clientY
      place()
    }
    place()
    /** The page bar takes its room, and gives it back in fullscreen, without the window resizing. */
    const bars = new ResizeObserver(place)
    const pageBar = document.querySelector('[data-testid="reader-page-nav"]')
    if (pageBar) bars.observe(pageBar)
    window.addEventListener('resize', place)
    if (mouse) window.addEventListener('pointermove', onPointer, { passive: true })
    return () => {
      bars.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('pointermove', onPointer)
    }
  }, [band, mouse, lineHeight, vertical])

  if (vertical && !mouse) return null

  return (
    <div data-testid="reader-ruler" aria-hidden className="pointer-events-none fixed inset-0 z-[15]">
      {clear && (
        <>
          <div
            data-testid="reader-ruler-above"
            className={cn(
              PANE,
              vertical
                ? 'inset-y-0 left-0 eink:border-r-2 forced-colors:border-r-2'
                : 'inset-x-0 top-0 eink:border-b-2 forced-colors:border-b-2',
            )}
            style={vertical ? { width: clear.top } : { height: clear.top }}
          />
          <div
            data-testid="reader-ruler-below"
            className={cn(
              PANE,
              vertical
                ? 'inset-y-0 right-0 eink:border-l-2 forced-colors:border-l-2'
                : 'inset-x-0 bottom-0 eink:border-t-2 forced-colors:border-t-2',
            )}
            style={vertical ? { left: clear.bottom } : { top: clear.bottom }}
          />
        </>
      )}
    </div>
  )
}
