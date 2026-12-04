import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from 'react'
import { Notice } from '~/client/features/account/ui'
import { MAX_POINTS_PER_PAGE, MAX_STROKES_PER_PAGE } from '~/shared/notes/limits'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import { MAX_PAGE_WIDTH, PageCanvas } from './PageCanvas'
import { isFull } from './room'

const count = (n: number) => n.toLocaleString('en-GB')

/** The stand-in's size is the page's: inline, as the canvas's own size is, since the scroll position depends on it. */
const PLACEHOLDER_SIZE = { aspectRatio: `${PAGE_WIDTH} / ${PAGE_HEIGHT}`, maxWidth: MAX_PAGE_WIDTH }

/**
 * One page of a note in the editor's column: its caption, a notice once it is full, and its canvas. The canvas is
 * mounted only while the page is within one screen of the viewport, and an empty box of the same size stands in for it
 * otherwise: each page is two canvases up to 900 CSS pixels wide, so fifty mounted at once would take gigabytes of
 * canvas memory on a high-density screen.
 */
export function PageSlot({
  id,
  number,
  total,
  nearAtFirst,
  actions,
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
  canvas: Omit<ComponentProps<typeof PageCanvas>, 'label'>
}) {
  const slotRef = useRef<HTMLElement>(null)
  const [near, setNear] = useState(nearAtFirst)
  useEffect(() => {
    const slot = slotRef.current
    if (!slot) return
    const observer = new IntersectionObserver((entries) => setNear(entries.some((entry) => entry.isIntersecting)), {
      rootMargin: '100% 0px',
    })
    observer.observe(slot)
    return () => observer.disconnect()
  }, [])

  const label = `Page ${number} of ${total}`
  const full = canvas.room !== undefined && isFull(canvas.room)
  return (
    <section ref={slotRef} aria-label={`Page ${number}`} data-page-id={id} tabIndex={-1} className="outline-none">
      <div className="mx-auto mb-2 flex max-w-[900px] items-center justify-between gap-3">
        <p className="text-[13.5px] font-medium text-muted" data-testid="note-page-caption">
          Page {number}
        </p>
        {actions}
      </div>
      {full && (
        <Notice kind="warning" data-testid="note-full">
          Page {number} is full: a page holds up to {count(MAX_STROKES_PER_PAGE)} strokes and{' '}
          {count(MAX_POINTS_PER_PAGE)} points. Erase something, or add a page to keep writing.
        </Notice>
      )}
      {near ? (
        <PageCanvas label={label} {...canvas} />
      ) : (
        <div
          aria-hidden
          data-testid="note-page-placeholder"
          className="mx-auto w-full rounded-sm bg-panel/60"
          style={PLACEHOLDER_SIZE}
        />
      )}
    </section>
  )
}
